const { app, dialog, shell } = require("electron");
const { spawn } = require("node:child_process");
const { basename, join } = require("node:path");
const { existsSync } = require("node:fs");
const { copyFile, mkdtemp, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");

let rendering = false;
let selectedBlender;
async function renderWarehouse(window, viewportModel) {
  if (!window || rendering) return "canceled";
  const viewport = viewportModel !== undefined;
  rendering = true;
  let scratch;
  try {
    let source;
    if (viewport) {
      if (!(viewportModel instanceof ArrayBuffer) || viewportModel.byteLength < 20 ||
          viewportModel.byteLength > 512 * 1024 * 1024) {
        throw new Error("Choose a smaller scene or use Performance graphics before rendering.");
      }
      const header = new DataView(viewportModel);
      if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
          header.getUint32(8, true) !== viewportModel.byteLength) {
        throw new Error("Could not export a valid warehouse model.");
      }
    } else {
      const model = await dialog.showOpenDialog(window, {
        title: "Choose a Warehouse Twin model exported as GLB",
        properties: ["openFile"],
        filters: [{ name: "glTF binary", extensions: ["glb"] }],
      });
      if (model.canceled) return "canceled";
      [source] = model.filePaths;
    }

    const isMac = process.platform === "darwin";
    const defaultBlender = isMac ? "/Applications/Blender.app/Contents/MacOS/Blender" : "";
    let application = selectedBlender || defaultBlender;
    if (!application || !existsSync(application)) {
      const choice = await dialog.showOpenDialog(window, {
        title: "Locate Blender (4.5 or later)",
        properties: ["openFile"],
        filters: [{ name: "Blender", extensions: [isMac ? "app" : "exe"] }],
      });
      if (choice.canceled) return "canceled";
      const selected = choice.filePaths[0];
      if (!/^blender(?:\.app|\.exe)$/i.test(basename(selected)))
        throw new Error("Choose the Blender application.");
      application = isMac ? join(selected, "Contents", "MacOS", "Blender") : selected;
      if (!existsSync(application)) throw new Error("Could not find the Blender executable.");
      selectedBlender = application;
    }

    let view = "viewport";
    if (!viewport) {
      const shot = await dialog.showMessageBox(window, {
        type: "question",
        message: "Choose the camera view for the ray-traced render",
        buttons: ["Interior cutaway", "Complete building", "Cancel"],
        cancelId: 2,
      });
      if (shot.response === 2) return "canceled";
      view = shot.response ? "exterior" : "interior";
    }
    const save = await dialog.showSaveDialog(window, {
      title: "Save the Blender Cycles render",
      defaultPath: "Warehouse Twin - Cycles.png",
      filters: [{ name: "PNG image", extensions: ["png"] }],
    });
    if (save.canceled || !save.filePath || window.isDestroyed()) return "canceled";

    scratch = await mkdtemp(join(tmpdir(), "warehouse-cycles-"));
    const output = join(scratch, "render.png");
    if (viewport) {
      source = join(scratch, "viewport.glb");
      await writeFile(source, Buffer.from(viewportModel));
    }
    const script = app.isPackaged
      ? join(process.resourcesPath, "render-warehouse.py")
      : join(app.getAppPath(), "desktop", "render-warehouse.py");
    const sky = join(app.isPackaged ? app.getAppPath() + ".unpacked" : app.getAppPath(),
      "dist", "materials", "daylight-sky.hdr");
    window.setTitle("CSCS Warehouse Twin · Rendering in Blender");
    await new Promise((resolve, reject) => {
      const child = spawn(application, [
        "--background", "--factory-startup", "--python-exit-code", "1", "--python", script, "--",
        source, output, view, sky,
      ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      const cancel = () => child.kill();
      window.once("closed", cancel);
      let details = "";
      const collect = (chunk) => { details = (details + chunk.toString()).slice(-1800); };
      child.stdout.on("data", collect);
      child.stderr.on("data", collect);
      child.once("error", reject);
      child.once("close", (code) => {
        window.removeListener("closed", cancel);
        if (code === 0 || window.isDestroyed()) resolve();
        else reject(new Error(details.trim() || `Blender exited with status ${code}.`));
      });
    });
    if (window.isDestroyed()) return "canceled";
    if (!existsSync(output)) throw new Error("Blender did not produce a PNG file.");
    await copyFile(output, save.filePath);
    shell.showItemInFolder(save.filePath);
    return "saved";
  } catch (error) {
    if (!window.isDestroyed()) dialog.showErrorBox("Blender render could not complete", error.message);
    return "canceled";
  } finally {
    if (!window.isDestroyed()) window.setTitle("CSCS Warehouse Twin");
    rendering = false;
    if (scratch) await rm(scratch, { recursive: true, force: true }).catch(console.warn);
  }
}

module.exports = { renderWarehouse };
