import test from "node:test";
import assert from "node:assert/strict";
import { createOperationsDemo } from "../src/domain/operationsDemo.ts";
import { applyAutomation } from "../src/domain/automation.ts";
import { configSchema, generateLayout, validateRecordSet } from "../src/domain/warehouse.ts";
import { parcelHandoff, parcelPose, parcelTurn } from "../src/domain/parcelRouting.ts";
import { demoShipment, getShipmentStage } from "../src/domain/demoShipment.ts";
import { applyOperation, availableOperations } from "../src/domain/operations.ts";

test("demo dispatches scanned parcels, holds unreadable ones and diverts oversize, with relabel recovery", () => {
  let next = 0;
  const id = () => "demo-test-" + ++next;
  const demo = createOperationsDemo((index) => `https://example.test/catalog/${index}.jpg`, id);
  const config = configSchema.parse(demo.config);
  assert.equal(validateRecordSet(demo.records, config), null);
  assert.equal(new Set(demo.records.filter(record => record.imageUrl).map(record => record.imageUrl)).size, 8);
  assert.equal(generateLayout(config).capacity, 984);
  const before = JSON.stringify(demo.records);
  let state = applyAutomation(config, demo.automation, { type: "demo-run" }, id);
  state = applyAutomation(config, state, { type: "equipment", equipmentId: "accumulation", enabled: false }, id);
  state = applyAutomation(config, state, { type: "step", seconds: 30 }, id);
  assert.ok(state.totes.some(tote => /paused|photo eye/.test(tote.reason)));
  state = applyAutomation(config, state, { type: "equipment", equipmentId: "accumulation", enabled: true }, id);
  for (let i = 0; i < 3; i++) state = applyAutomation(config, state, { type: "step", seconds: 30 }, id);
  assert.deepEqual(state.totes.map(tote => [tote.equipmentId, tote.parcel?.route, tote.parcel?.read]), [
    ["ready", "Standard", "Read"], ["exception", "Exception", "No read"], ["irregular", "Irregular", "Read"],
    ["carrier-parcel", undefined, "Read"],
  ]);
  assert.deepEqual(state.totes[3].visited.filter(id => id.startsWith("parcel-lift")), ["parcel-lift-mezz", "parcel-lift-ground"]);
  assert.equal(state.missions.filter(mission => mission.status === "Completed").length, 4);
  assert.equal(state.missions.filter(mission => mission.load?.droppedAt !== undefined).length, 4);
  assert.ok(state.totes[0].visited.includes("pack-1"));
  state = applyAutomation(config, state, { type: "relabel", toteId: state.totes[1].id, barcode: "REPRINT-105" }, id);
  assert.equal(state.totes[1].equipmentId, "induct");
  for (let i = 0; i < 3; i++) state = applyAutomation(config, state, { type: "step", seconds: 30 }, id);
  assert.equal(state.totes[1].equipmentId, "ready");
  assert.equal(state.totes[1].parcel?.relabeled, true);
  assert.equal(JSON.stringify(demo.records), before);
});

test("the interactive training shipment conserves stock from receiving to mezzanine and dispatch", () => {
  const id = () => crypto.randomUUID();
  const demo = createOperationsDemo(i => `https://example.test/item-${i}.jpg`, id);
  const warehouse = { ...demo, id: id(), events: [], version: 1, createdAt: "", updatedAt: "" };
  const operations = ["arrive", "receive", "putaway", "pick", "pack", "arrive", "load", "dispatch"];
  operations.forEach((type, index) => {
    const stage = getShipmentStage(warehouse);
    assert.equal(stage?.index, index);
    assert.equal(stage?.operation?.type, type);
    warehouse.records = applyOperation(warehouse, stage!.operation!, id).records;
    assert.equal(validateRecordSet(warehouse.records, warehouse.config), null);
  });
  const stock = warehouse.records.filter(record => record.kind !== "Truck" && record.batch === demoShipment.lot);
  assert.equal(stock.reduce((sum, record) => sum + record.quantity, 0), 36);
  assert.ok(stock.every(record => record.sku === "DEMO-VAL-16" && record.source === "Example" && record.imageUrl));
  assert.equal(stock.find(record => record.status === "Dispatched")?.quantity, 12);
  assert.equal(getShipmentStage(warehouse)?.index, operations.length);
  const candidate = warehouse.records.find(record => record.locationId === "STG-05")!;
  assert.ok(availableOperations(candidate).includes("cross-dock"));
  const dispatch = applyOperation(warehouse, { type: "cross-dock", recordId: candidate.id,
    locationId: "OUT-01", reference: "XDOCK-OS-32" }, id);
  assert.equal(validateRecordSet(dispatch.records, warehouse.config), null);
  assert.ok(dispatch.records.some(record => record.reference === "XDOCK-OS-32" && record.loadedOnTruckId === "DEMO-OUT-TRUCK"));
});

test("the campus uses connected receiving and packing turns and separate sorter exits", () => {
  const demo = createOperationsDemo(() => "", () => crypto.randomUUID());
  const modules = new Map(demo.config.design!.floors[0].modules.map(module => [module.id, module]));
  const get = (id: string) => modules.get(id)!;
  const turn = parcelTurn(get("west-turn"), get("scan"));
  const start = parcelPose(turn, 0);
  const finish = parcelPose(turn, 1);
  assert.ok(Math.abs(start.x - finish.x) > 1);
  assert.ok(Math.abs(start.z - finish.z) > 1);
  const sorter = get("sorter");
  assert.ok(parcelHandoff(sorter, get("exception-lane")).deck[0].z > sorter.z);
  assert.ok(parcelHandoff(sorter, get("irregular-lane")).deck[0].z < sorter.z);
  assert.ok(get("induct").z < -10 && get("pack-1").z > 10 && get("ready").z > get("pack-1").z);
});
