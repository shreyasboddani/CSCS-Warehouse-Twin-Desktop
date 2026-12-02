import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { extractFile } from "@electron/asar";

const [resources, version, channel, platform] = process.argv.slice(2);
const archive = join(resources, "app.asar");
const metadata = JSON.parse(extractFile(archive, "package.json"));
assert.equal(metadata.version, version);
assert.equal(metadata.warehouseSignedUpdates === true, channel === "signed");

for (const file of ["models/warehouse-details.glb", "desktop/warehouse-cinematic.jpg", "index.html"]) {
  assert.deepEqual(extractFile(archive, join("dist", file)), readFileSync(join("dist", file)),
    `Bundled ${file} does not match the build.`);
}
for (const file of ["desktop/main.cjs", "desktop/updates.cjs", "dist-desktop/server.mjs"]) {
  assert.ok(extractFile(archive, join(...file.split("/"))).length, `Missing ${file}.`);
}
assert.deepEqual(readFileSync(join(resources, "render-warehouse.py")), readFileSync("desktop/render-warehouse.py"));

if (channel === "signed") {
  const feed = readFileSync(join(resources, "app-update.yml"), "utf8");
  assert.match(feed, /^provider: github$/m);
  assert.match(feed, /^repo: CSCS-Warehouse-Twin-Desktop$/m);
  assert.doesNotMatch(feed, /^token:/m);
  if (platform === "win") assert.match(feed, /^publisherName:/m);
}
