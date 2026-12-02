import test from "node:test";
import assert from "node:assert/strict";
import { importCsv, importItemMaster, itemMasterSample } from "../src/domain/csv.ts";
import { indexItemMaster, itemKey, isPhysicalStock } from "../src/domain/itemMaster.ts";
import { packCartons, storageBinSize } from "../src/domain/cartons.ts";
import { defaultConfig, generateLayout, showcaseWarehouse, validateRecordSet } from "../src/domain/warehouse.ts";

test("Item Master joins the exact SKU and stock unit, even at a mapped address", () => {
  const master = importItemMaster(itemMasterSample);
  assert.deepEqual(master.errors, []);
  const item = master.items[0];
  assert.ok(Math.abs(item.width - 0.3048) < 1e-10);
  assert.equal(indexItemMaster(master.items).get(itemKey("SKU-001", "CASES")), item);
  assert.equal(indexItemMaster(master.items).get(itemKey("SKU-001", "units")), undefined);

  const locationId = "A01-L-B01-L01-01";
  const config = { ...defaultConfig, locationMappings: [{ externalId: "SITE-A-001", locationId }] };
  const csv = "id,locationId,sku,quantity,unit,inventoryUrl\nBIN1,SITE-A-001,SKU-001,0,cases,https://example.test/inventory/BIN1";
  const stock = importCsv(csv, config, master.items);
  assert.deepEqual(stock.errors, []);
  assert.equal(stock.records[0].label, item.name);
  assert.equal(stock.records[0].locationId, locationId);
  assert.equal(isPhysicalStock(stock.records[0]), false);
  assert.equal(stock.records[0].inventoryUrl, "https://example.test/inventory/BIN1");
  assert.equal(importItemMaster(itemMasterSample + "\nSKU-001,CASES,Duplicate,1,1,1,m,").errors.length, 1);
});

test("cartons preserve dimensions and bounds while excess or unknown stock remains visible as a marker", () => {
  const item = { sku: "P1", unit: "cases", name: "Test product", width: 0.2, depth: 0.3, height: 0.25 };
  const size = storageBinSize(2);
  const { cartons, unrepresented } = packCartons([{ item, quantity: 3 }, { quantity: 2 }], size);
  assert.equal(cartons.length, 3);
  assert.equal(unrepresented, 2);
  for (const carton of cartons) {
    assert.equal(carton.width * carton.depth, item.width * item.depth);
    assert.equal(carton.height, item.height);
    assert.ok(carton.x >= -size.width / 2 && carton.x + carton.width <= size.width / 2);
    assert.ok(carton.z >= -size.depth / 2 && carton.z + carton.depth <= size.depth / 2);
    assert.ok(carton.y >= 0 && carton.y + carton.height <= size.height);
  }
  const oversized = packCartons([{ item: { ...item, height: 2 }, quantity: 4 }], size);
  assert.deepEqual(oversized, { cartons: [], unrepresented: 4 });
});

test("the Studio example has valid dimensioned inventory and selectable empty locations", () => {
  const sample = showcaseWarehouse();
  const layout = generateLayout(sample.config);
  const items = indexItemMaster(sample.itemMaster);
  const stock = sample.records.filter((record) => record.kind === "Inventory");
  assert.equal(validateRecordSet(sample.records, sample.config), null);
  assert.ok(stock.length > 120 && stock.length < layout.capacity);
  assert.ok(stock.every((record) => record.source === "Example" && items.has(itemKey(record.sku, record.unit))));
  assert.notEqual(stock.find((record) => record.id.startsWith("EX-SHELF"))?.batch, undefined);
});
