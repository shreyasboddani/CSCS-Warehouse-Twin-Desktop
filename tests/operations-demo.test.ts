import test from "node:test";
import assert from "node:assert/strict";
import { createOperationsDemo } from "../src/domain/operationsDemo.ts";
import { applyAutomation } from "../src/domain/automation.ts";
import { configSchema, generateLayout, validateRecordSet } from "../src/domain/warehouse.ts";

test("demo dispatches scanned parcels, holds unreadable ones and diverts oversize, with relabel recovery", () => {
  let next = 0;
  const id = () => "demo-test-" + ++next;
  const demo = createOperationsDemo((index) => `https://example.test/catalog/${index}.jpg`, id);
  const config = configSchema.parse(demo.config);
  assert.equal(validateRecordSet(demo.records, config), null);
  assert.equal(new Set(demo.records.filter(record => record.imageUrl).map(record => record.imageUrl)).size, 8);
  assert.equal(generateLayout(config).capacity, 768);
  const before = JSON.stringify(demo.records);
  let state = applyAutomation(config, demo.automation, { type: "demo-run" }, id);
  state = applyAutomation(config, state, { type: "equipment", equipmentId: "accumulation", enabled: false }, id);
  state = applyAutomation(config, state, { type: "step", seconds: 30 }, id);
  assert.ok(state.totes.some(tote => /paused|photo eye/.test(tote.reason)));
  state = applyAutomation(config, state, { type: "equipment", equipmentId: "accumulation", enabled: true }, id);
  for (let i = 0; i < 3; i++) state = applyAutomation(config, state, { type: "step", seconds: 30 }, id);
  assert.deepEqual(state.totes.map(tote => [tote.equipmentId, tote.parcel?.route, tote.parcel?.read]), [
    ["ready", "Standard", "Read"], ["exception", "Exception", "No read"], ["irregular", "Irregular", "Read"],
  ]);
  assert.equal(state.missions.filter(mission => mission.status === "Completed").length, 4);
  state = applyAutomation(config, state, { type: "relabel", toteId: state.totes[1].id, barcode: "REPRINT-105" }, id);
  assert.equal(state.totes[1].equipmentId, "induct");
  for (let i = 0; i < 3; i++) state = applyAutomation(config, state, { type: "step", seconds: 30 }, id);
  assert.equal(state.totes[1].equipmentId, "ready");
  assert.equal(state.totes[1].parcel?.relabeled, true);
  assert.equal(JSON.stringify(demo.records), before);
});
