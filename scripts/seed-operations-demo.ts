import { createHash, randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { imageSignature } from "../src/domain/media.ts";
import { createOperationsDemo, demoItems, operationsDemoName } from "../src/domain/operationsDemo.ts";
import type { Warehouse } from "../src/domain/warehouse.ts";

const [databaseFile, photosFolder, email] = process.argv.slice(2);
if (!databaseFile || !photosFolder || !statSync(databaseFile).isFile()) {
  throw new Error("Usage: node --import tsx scripts/seed-operations-demo.ts existing-warehouse.db photo-folder [account-email]");
}
const images = demoItems.map((item, index) => {
  const data = readFileSync(join(photosFolder, `product-${index}.jpg`));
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
    const existing = database.prepare("SELECT id FROM warehouses WHERE tenant_id = ? AND json_extract(payload, '$.config.name') = ?")
      .get(account.tenant_id, operationsDemoName);
    if (existing) {
      console.log(JSON.stringify({ id: existing.id, name: operationsDemoName, action: "already present" }));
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
