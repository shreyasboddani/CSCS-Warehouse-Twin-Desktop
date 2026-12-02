import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { latestRelease } = require("../desktop/updates.cjs");

test("preview checks select the newest compatible uploaded desktop release", () => {
  const mac = { name: "CSCS-Warehouse-Twin-0.1.2-mac-arm64.dmg", state: "uploaded" };
  const windows = { name: "CSCS-Warehouse-Twin-0.1.2-win-x64.exe", state: "uploaded" };
  const releases = [
    { tag_name: "v0.1.3", draft: true, assets: [mac, windows] },
    { tag_name: "v0.1.2", assets: [mac] },
    { tag_name: "v0.1.2-preview.2", assets: [mac, windows] },
    { tag_name: "v0.1.3-preview.1", assets: [{ ...mac, state: "new" }] },
    { tag_name: "old", assets: [windows] },
  ];
  assert.equal(latestRelease(releases, "0.1.1", "darwin", "arm64").version, "0.1.2");
  assert.equal(latestRelease(releases, "0.1.1", "win32", "x64").version, "0.1.2-preview.2");
  assert.equal(latestRelease(releases, "0.1.2", "darwin", "arm64"), undefined);
  assert.equal(latestRelease(releases, "0.1.1", "darwin", "x64"), undefined);
});
