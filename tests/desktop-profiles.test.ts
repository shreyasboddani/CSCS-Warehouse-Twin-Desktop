import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApplication } from "../server/index.ts";
import { portableSchema } from "../src/domain/portableWarehouse.ts";

test("desktop opens existing local users, saves the active profile, and imports a warehouse with independent photos", async () => {
  const dir = await mkdtemp(join(tmpdir(), "warehouse-profiles-"));
  const database = join(dir, "warehouse.db");
  let stop = async () => {};
  async function start(local: boolean) {
    await stop();
    const workspace = createApplication(database, undefined, undefined, { localProfiles: local });
    await workspace.ready;
    workspace.server.listen(0, "127.0.0.1");
    await once(workspace.server, "listening");
    const address = workspace.server.address();
    assert.ok(address && typeof address !== "string");
    const origin = "http://127.0.0.1:" + address.port;
    stop = async () => {
      await new Promise<void>(resolve => workspace.server.close(() => resolve()));
      await workspace.close();
    };
    return (route: string, method = "GET", body?: unknown, cookie?: string) => fetch(origin + "/api/v1" + route, {
      method,
      headers: { origin, ...(cookie ? { cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  try {
    let request = await start(false);
    const enrollment = await request("/auth/register", "POST", {
      email: "legacy@example.test", password: "legacy-test-credentials", name: "Existing", workspace: "Existing workspace",
    });
    assert.equal(enrollment.status, 201);
    const legacy = (await enrollment.json()).user;
    const cookie = enrollment.headers.get("set-cookie")!.split(";")[0];
    const seed = (await (await request("/warehouses", "POST", { example: true }, cookie)).json()).warehouse;
    const starter = seed.records.find((record: { kind: string }) => record.kind === "Inventory");
    assert.ok(starter);
    const jpeg = Buffer.from("ffd8ffe000104a4649460001", "hex");
    const uploaded = await request(`/warehouses/${seed.id}/images`, "POST", { mime: "image/jpeg", data: jpeg.toString("base64") }, cookie);
    assert.equal(uploaded.status, 201);
    const { imageUrl } = await uploaded.json();
    const recordResponse = await request(`/warehouses/${seed.id}/records/${starter.id}`, "PUT",
      { version: seed.version, record: { ...starter, imageUrl } }, cookie);
    assert.equal(recordResponse.status, 200);
    assert.equal((await request(`/desktop/warehouses/${seed.id}/export`, "GET", undefined, cookie)).status, 404);

    request = await start(true);
    assert.equal((await (await request("/auth/me")).json()).user.id, legacy.id);
    assert.equal((await (await request("/warehouses")).json()).warehouses[0].id, seed.id);
    const exported = await request(`/desktop/warehouses/${seed.id}/export`);
    assert.equal(exported.status, 200);
    const bundle = portableSchema.parse(await exported.json());
    assert.deepEqual(bundle.photos.map(photo => photo.mime), ["image/jpeg"]);
    assert.ok(bundle.warehouse.itemMaster?.length);
    assert.ok(!JSON.stringify(bundle).includes("legacy@example.test"));

    const newProfile = await request("/desktop/profiles", "POST", { name: "Account 2" });
    assert.equal(newProfile.status, 201);
    const second = (await newProfile.json()).user;
    assert.deepEqual((await (await request("/warehouses")).json()).warehouses, []);
    assert.equal((await request(`/desktop/warehouses/${seed.id}/export`)).status, 404);
    assert.equal((await request("/desktop/warehouses/import", "POST", { ...bundle, version: 99 })).status, 422);
    const imported = await request("/desktop/warehouses/import", "POST", bundle);
    assert.equal(imported.status, 201);
    const { warehouse } = await imported.json();
    assert.notEqual(warehouse.id, seed.id);
    assert.deepEqual(warehouse.config, bundle.warehouse.config);
    assert.equal(warehouse.records.length, bundle.warehouse.records.length);
    const photoRecord = warehouse.records.find((record: { id: string }) => record.id === starter.id);
    assert.ok(photoRecord.imageUrl.includes(warehouse.id));
    assert.notEqual(photoRecord.imageUrl, imageUrl);
    const photo = await request(photoRecord.imageUrl.slice("/api/v1".length));
    assert.deepEqual(Buffer.from(await photo.arrayBuffer()), jpeg);
    assert.equal((await request("/desktop/profiles/" + second.id, "PATCH", { name: "Demo laptop" })).status, 200);
    request = await start(true);
    assert.equal((await (await request("/auth/me")).json()).user.name, "Demo laptop");
    assert.equal((await request("/desktop/profiles/" + legacy.id + "/activate", "POST", {})).status, 200);
    assert.equal((await (await request("/warehouses")).json()).warehouses[0].id, seed.id);
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
});
