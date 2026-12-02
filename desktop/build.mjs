import { mkdir, copyFile } from "node:fs/promises";
import { build } from "esbuild";

await build({
  entryPoints: ["desktop/server.ts"],
  outfile: "dist-desktop/server.mjs",
  bundle: true,
  packages: "external",
  platform: "node",
  target: "node22",
  format: "esm",
  logLevel: "info",
});
await mkdir("dist/desktop", { recursive: true });
await copyFile("desktop/warehouse-cinematic.jpg", "dist/desktop/warehouse-cinematic.jpg");
