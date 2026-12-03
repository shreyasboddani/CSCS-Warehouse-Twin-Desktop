import { createModule, outlineTemplate } from "./design.js";
import { createParcelDemoRun } from "./automation.js";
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
    add("aisle", "rack-" + i, "Storage aisle " + i, i, -29 + (i - 1) * 7, -9, { bays: 8, levels: 4, bins: 2 });
  for (let i = 1; i <= 3; i++) {
    add("inbound", "in-" + i, "Receiving dock " + i, i, -27 + (i - 1) * 6, -28.25);
    add("outbound", "out-" + i, "Dispatch dock " + i, i, 21 + (i - 1) * 6, 28.25, { rotation: 180 });
    add("staging", "stg-" + i, "Inbound staging " + i, i, -27 + (i - 1) * 6, -23);
    add("packing", "pack-" + i, "Packing station " + i, i, 17 + (i - 1) * 4, 16, { rotation: 180 });
  }
  add("returns", "returns", "Returns cage", 1, -35, -21);
  add("quality", "exception", "Exception and relabel", 1, .5, 13.8, { parcelStage: "exception", sourceId: "exception-lane" });
  add("quality", "irregular", "Irregulars · measure and weigh", 2, .5, 2.1, { parcelStage: "irregular", sourceId: "irregular-lane" });
  add("staging", "ready", "Palletized freight to dispatch", 4, 16.4, 7, { sourceId: "palletize", rotation: 90 });
  const line: Array<[DesignModule["kind"], string, string, number, number, DesignModule["parcelStage"]]> = [
    ["robot-arm", "induct", "01  Robotic induction", -32, 3, "induct"],
    ["belt", "singulate", "02  Singulator", -28.5, 4, "singulate"],
    ["belt", "gap", "03  Gapper", -24.5, 4, "gap"],
    ["roller", "align", "04  Side aligner", -21, 3, "align"],
    ["belt", "scan", "05  Barcode scan tunnel", -17.5, 4, "scan"],
    ["belt", "trunk-belt", "06  Belt conveyor", -12.5, 6, undefined],
    ["belt", "eye", "07  Photo-eye zone", -8.5, 2, "photo-eye"],
    ["roller", "accumulation", "08  Accumulation rollers", -4.5, 6, undefined],
    ["sorter", "sorter", "09  Three-way divert", .5, 4, "divert"],
    ["machine", "bag", "10  Smalls bagging", 4.5, 4, "bag"],
    ["asrs", "carousel", "11  Tote carousel buffer", 8.5, 4, "carousel"],
    ["robot-arm", "palletize", "12  Palletizing cell", 12.5, 4, "palletize"],
  ];
  line.forEach(([kind, id, name, x, depth, parcelStage], i) => {
    add(kind, id, name, 20 + i, x, 7, {
      rotation: 270, width: kind === "belt" || kind === "roller" ? 1.05 : kind === "sorter" ? 1.65 : 2.36,
      depth, height: kind === "asrs" ? 2.75 : kind === "robot-arm" ? 2.25 : kind === "machine" ? 1.18 : .9,
      speed: kind === "belt" || kind === "sorter" || kind === "roller" ? 1.65 : 1,
      task: parcelStage === "divert" ? "sort" : parcelStage === "palletize" || parcelStage === "induct" ? "palletize" : "transport",
      parcelStage, sourceId: line[i - 1]?.[1], targetId: line[i + 1]?.[1] ?? "ready",
      ...(id === "sorter" ? { exceptionTargetId: "exception-lane", irregularTargetId: "irregular-lane" } : {}),
    });
  });
  add("roller", "exception-lane", "Reject rollers", 41, .5, 10.3,
    { depth: 4.7, height: .9, speed: 1.45, sourceId: "sorter", targetId: "exception" });
  add("roller", "irregular-lane", "Oversize bypass", 42, .5, 3.97,
    { rotation: 180, depth: 1.45, height: .9, speed: 1.45, sourceId: "sorter", targetId: "irregular" });
  add("forklift", "fork", "Receiving electric forklift", 1, -33, -14);
  add("pallet-buffer", "pallet-buffer", "AMR pickup pallet", 1, 21, -10);
  add("charger", "charger-amr", "AMR charging dock", 1, 30, -16);
  add("amr", "amr", "AMR 01 · replenishment", 1, 27.8, -16, { speed: 1.2, task: "replenish",
    route: [{ x: 27.8, z: -16 }, { x: 27.8, z: -10 }, { x: 23.3, z: -10 }], targetId: "pallet-buffer" });
  add("charger", "charger-agv", "AGV charging dock", 2, 34, -4);
  add("agv", "agv", "AGV 02 · cross-dock", 2, 31.65, -4, { speed: 1.1, task: "transport",
    route: [{ x: 31.65, z: -4 }, { x: 31.65, z: 4 }, { x: 23.1, z: 4 }] });
  add("tugger", "tugger", "Tugger 03 · dispatch", 3, 36, 9, { speed: 1.3, task: "transport",
    route: [{ x: 36, z: 9 }, { x: 36, z: 20 }, { x: 27, z: 20 }] });
  add("humanoid", "humanoid", "Material handler · pick assist", 4, 16.5, -22, { speed: .65, task: "pick-assist",
    route: [{ x: 16.5, z: -22 }, { x: 16.5, z: -16 }, { x: 13.8, z: -16 }] });
  const config: WarehouseConfig = {
    ...defaultConfig, name: operationsDemoName, site: "Atlanta area · simulated inventory", width: 82, depth: 58, aisles: 6,
    bays: 8, levels: 4, bins: 2, packStations: 3, inboundDoors: 3, outboundDoors: 3, stagingLanes: 4,
    qualityStations: 2, returnsLanes: 1, yardDepth: 17, ceilingHeight: 10.5,
    design: { version: 1, grid: .25, floors: [{ id: "ground", name: "Fulfillment floor", height: 10.5,
      outline: outlineTemplate("rectangle", 82, 58), modules: equipment }] },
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
    if ((i * 27 + Math.floor(i / 19)) % 11 > 7) return;
    const selection = (Math.floor(i / 3) + (loc.aisle ?? 0)) % demoItems.length;
    const quantity = [5 + i % 8, 16 + i % 41, 7 + i % 6, 3 + i % 3, 1 + i % 2, 18 + i % 42, 4 + i % 6, 15 + i % 30][selection];
    addStock(loc.id, selection, quantity, i % 119 === 0 ? { status: "On hold" } : {});
  });
  addStock("STG-01", 0, 10, { kind: "Handling unit", status: "Received", reference: "ASN-DEMO-013", destination: storage[0].id });
  addStock("STG-02", 2, 6, { kind: "Handling unit", status: "Received", reference: "ASN-DEMO-014" });
  addStock("QC-01", 1, 5, { kind: "Handling unit", status: "On hold", reference: "QC-DEMO-003" });
  addStock("RET-01", 6, 3, { kind: "Handling unit", status: "Received", reference: "RMA-DEMO-054" });
  addStock("PACK-01", 5, 12, { kind: "Packing task", status: "Packing", reference: "ORDER-DEMO-2101", destination: "Savannah" });
  addStock("PACK-02", 7, 12, { kind: "Packing task", status: "Packing", reference: "ORDER-DEMO-2102", destination: "Charlotte" });
  for (const [id, label, locationId, reference, destination] of [
    ["DEMO-IN-TRUCK", "Receiving trailer 407", "IN-01", "ASN-DEMO-013", "Receiving"],
    ["DEMO-OUT-TRUCK", "Outbound trailer 218", "OUT-01", "SHIP-DEMO-102", "Savannah"],
  ]) records.push(recordSchema.parse({ ...base, id, kind: "Truck", status: "At dock", quantity: 4,
    label, locationId, reference, destination }));
  const issue = validateRecordSet(records, config);
  if (issue) throw new Error(issue);
  const automation = createParcelDemoRun(config, nextId, false);
  return { config, records, itemMaster: demoItems, automation };
}
