const { app, dialog, shell } = require("electron");
const { spawn } = require("node:child_process");
const { basename, join } = require("node:path");
const { existsSync } = require("node:fs");

let rendering = false;
async function renderWarehouse(window) {
  if (!window || rendering) return;
  rendering = true;
  try {
    const model = await dialog.showOpenDialog(window, {
      title: "Choose a Warehouse Twin model exported as GLB",
      properties: ["openFile"],
      filters: [{ name: "glTF binary", extensions: ["glb"] }],
    });
    if (model.canceled) return;

    const isMac = process.platform === "darwin";
    const defaultBlender = isMac ? "/Applications/Blender.app/Contents/MacOS/Blender" : "";
    let application = defaultBlender;
    if (!application || !existsSync(application)) {
      const choice = await dialog.showOpenDialog(window, {
        title: "Locate Blender (4.5 or later)",
        properties: ["openFile"],
        filters: [{ name: "Blender", extensions: [isMac ? "app" : "exe"] }],
      });
      if (choice.canceled) return;
      const selected = choice.filePaths[0];
      if (!/^blender(?:\.app|\.exe)$/i.test(basename(selected)))
        throw new Error("Choose the Blender application.");
      application = isMac ? join(selected, "Contents", "MacOS", "Blender") : selected;
    }

    const shot = await dialog.showMessageBox(window, {
      type: "question",
      message: "Choose the camera view for the ray-traced render",
      buttons: ["Interior cutaway", "Complete building", "Cancel"],
      cancelId: 2,
    });
    if (shot.response === 2) return;
    const save = await dialog.showSaveDialog(window, {
      title: "Save the Blender Cycles render",
      defaultPath: "Warehouse Twin - Cycles.png",
      filters: [{ name: "PNG image", extensions: ["png"] }],
    });
    if (save.canceled || !save.filePath) return;

    const script = app.isPackaged
      ? join(process.resourcesPath, "render-warehouse.py")
      : join(app.getAppPath(), "desktop", "render-warehouse.py");
    window.setTitle("CSCS Warehouse Twin · Rendering in Blender");
    await new Promise((resolve, reject) => {
      const process = spawn(application, [
        "--background", "--factory-startup", "--python-exit-code", "1", "--python", script, "--",
        model.filePaths[0], save.filePath, shot.response ? "exterior" : "interior",
      ], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
      let details = "";
      process.stderr.on("data", (chunk) => { details = (details + chunk.toString()).slice(-1800); });
      process.once("error", reject);
      process.once("close", (code) => code === 0
        ? resolve() : reject(new Error(details.trim() || `Blender exited with status ${code}.`)));
    });
    if (!existsSync(save.filePath)) throw new Error("Blender did not produce a PNG file.");
    shell.showItemInFolder(save.filePath);
  } catch (error) {
    dialog.showErrorBox("Blender render could not complete", error.message);
  } finally {
    if (!window.isDestroyed()) window.setTitle("CSCS Warehouse Twin");
    rendering = false;
  }
}

module.exports = { renderWarehouse };
