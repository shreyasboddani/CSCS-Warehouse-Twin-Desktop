import { createHash, randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { imageSignature } from "../src/domain/media.ts";
import { createOperationsDemo, demoItems, operationsDemoName } from "../src/domain/operationsDemo.ts";
import type { Warehouse } from "../src/domain/warehouse.ts";

const [databaseFile, input, email] = process.argv.slice(2);
if (!databaseFile || !input || !statSync(databaseFile).isFile()) {
  throw new Error("Usage: node --import tsx scripts/seed-operations-demo.ts existing-warehouse.db photo-folder|--upgrade [account-email]");
}
const upgrading = input === "--upgrade";
const images = upgrading ? [] : demoItems.map((item, index) => {
  const data = readFileSync(join(input, `product-${index}.jpg`));
  if (!imageSignature(data, "image/jpeg")) throw new Error(`Missing or invalid catalog image for ${item.sku}.`);
  return { id: randomUUID(), digest: createHash("sha256").update(data).digest("hex"), data: data.toString("base64") };
});
if (new Set(images.map((image) => image.digest)).size !== images.length)
  throw new Error("Use a distinct image for each demo product.");
const database = new DatabaseSync(databaseFile);
try {
  database.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;");
  try {
    const accounts = (email ? database.prepare("SELECT name, tenant_id FROM users WHERE email = ?").all(email.trim().toLowerCase())
      : database.prepare("SELECT name, tenant_id FROM users").all()) as { name: string; tenant_id: string }[];
    if (accounts.length !== 1) throw new Error("Select a single local account by passing its email.");
    const account = accounts[0];
    const existing = database.prepare("SELECT id, payload FROM warehouses WHERE tenant_id = ? AND json_extract(payload, '$.config.name') = ?")
      .get(account.tenant_id, operationsDemoName) as { id: string; payload: string } | undefined;
    if (upgrading && !existing) throw new Error("The original demo is missing from this account.");
    if (existing) {
      const warehouse = JSON.parse(existing.payload) as Warehouse;
      if (!upgrading || warehouse.config.design?.floors.some(floor => floor.mezzanine)) {
        console.log(JSON.stringify({ id: existing.id, name: operationsDemoName, action: "already present" }));
      } else {
        if (warehouse.events[0]?.action !== "Simulated warehouse created" ||
          warehouse.events.slice(1).some(entry => !entry.action.startsWith("Simulation:")) ||
          warehouse.records.some(record => record.source !== "Example")) {
          throw new Error("The demo has warehouse or inventory edits. Preserve it and create a fresh demo instead.");
        }
        const photoUrls = demoItems.map(item => {
          const url = warehouse.records.find(record => record.sku === item.sku && record.imageUrl)?.imageUrl;
          const prefix = `/api/v1/warehouses/${existing.id}/images/`;
          if (!url?.startsWith(prefix) || !database.prepare(
            "SELECT 1 FROM record_images WHERE id=? AND warehouse_id=? AND tenant_id=?",
          ).get(url.slice(prefix.length), existing.id, account.tenant_id)) {
            throw new Error(`Missing saved photo for ${item.sku}.`);
          }
          return url;
        });
        const updated = createOperationsDemo(index => photoUrls[index], randomUUID);
        const at = new Date().toISOString();
        const next: Warehouse = {
          ...warehouse, ...updated, version: warehouse.version + 1, updatedAt: at,
          events: [...warehouse.events, { id: randomUUID(), at, action: "Demo campus upgraded",
            entityId: existing.id, actor: account.name, message: "Added mezzanine picking, tote lift, dock staging and training shipment 4407." }],
        };
        const result = database.prepare("UPDATE warehouses SET version=?,payload=? WHERE id=? AND tenant_id=? AND version=?")
          .run(next.version, JSON.stringify(next), existing.id, account.tenant_id, warehouse.version);
        if (result.changes !== 1) throw new Error("The demo was just edited. Please retry.");
        console.log(JSON.stringify({ id: next.id, name: next.config.name, action: "upgraded", records: next.records.length,
          floors: next.config.design?.floors.length, photos: photoUrls.length }));
      }
    } else {
      const id = randomUUID();
      const now = new Date().toISOString();
      const demo = createOperationsDemo((index) => `/api/v1/warehouses/${id}/images/${images[index].id}`, randomUUID);
      const warehouse: Warehouse = {
        ...demo, id, version: 1, createdAt: now, updatedAt: now,
        events: [{ id: randomUUID(), at: now, action: "Simulated warehouse created", entityId: id,
          message: "Seeded sample records, Item Master, catalog photos and parcel and robot routes.", actor: account.name }],
      };
      database.prepare("INSERT INTO warehouses (id, tenant_id, version, payload) VALUES (?,?,?,?)")
        .run(id, account.tenant_id, warehouse.version, JSON.stringify(warehouse));
      const insertPhoto = database.prepare(
        "INSERT INTO record_images (id, tenant_id, warehouse_id, digest, mime, data, created_at) VALUES (?,?,?,?,?,?,?)",
      );
      for (const image of images) insertPhoto.run(image.id, account.tenant_id, id, image.digest, "image/jpeg", image.data, now);
      console.log(JSON.stringify({ id, name: operationsDemoName, records: warehouse.records.length,
        photos: images.length, robots: warehouse.automation?.robots.length, stations: warehouse.automation?.equipment.length }));
    }
    database.exec("COMMIT;");
  } catch (error) {
    database.exec("ROLLBACK;");
    throw error;
  }
} finally {
  database.close();
}
