const { app, BrowserWindow, dialog, ipcMain, Menu, shell, utilityProcess } = require("electron");
const { randomBytes } = require("node:crypto");
const { dirname, join } = require("node:path");
const { mkdtemp, writeFile, rename, unlink, rmdir } = require("node:fs/promises");
const { renderWarehouse } = require("./render.cjs");
const { createUpdates } = require("./updates.cjs");

let window;
let worker;
let origin;
let quitting = false;
const accessKey = randomBytes(32).toString("hex");

async function startWorkspace() {
  const root = app.getAppPath();
  const dataDirectory = app.getPath("userData");
  const env = { ...process.env, NODE_ENV: "development", WAREHOUSE_DESKTOP_KEY: accessKey };
  for (const key of ["PUBLIC_ORIGIN", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "DATABASE_URL"]) delete env[key];
  worker = utilityProcess.fork(join(root, "dist-desktop", "server.mjs"), [
    join(dataDirectory, "warehouse.db"), join(root, "dist"),
  ], { env, serviceName: "Warehouse Twin local database" });
  const port = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("The workspace server did not start in time.")), 20000);
    worker.once("message", (message) => {
      clearTimeout(timeout);
      if (Number.isInteger(message.port)) resolve(message.port);
      else reject(new Error("The workspace database could not be opened."));
    });
    worker.once("exit", () => {
      clearTimeout(timeout);
      reject(new Error("The workspace server closed."));
    });
  });
  origin = `http://127.0.0.1:${port}`;
  worker.once("exit", () => {
    if (!quitting) {
      dialog.showErrorBox("Warehouse Twin closed the local server", "Reopen Warehouse Twin to reconnect to your workspace.");
      app.quit();
    }
  });
}

async function openWindow() {
  window = new BrowserWindow({
    title: "CSCS Warehouse Twin",
    width: 1460, height: 960,
    minWidth: 760, minHeight: 580,
    backgroundColor: "#eef3f8",
    show: false,
    webPreferences: {
      partition: "persist:warehouse-twin",
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(__dirname, "preload.cjs"),
      spellcheck: false,
    },
  });
  const contents = window.webContents;
  contents.session.webRequest.onBeforeSendHeaders({ urls: [origin + "/*"] }, (details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, "X-Warehouse-Desktop": accessKey } });
  });
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  contents.session.setPermissionCheckHandler(() => false);
  contents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  contents.on("will-redirect", (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    const target = new URL(url);
    if (target.protocol === "https:" && !target.username && !target.password) void shell.openExternal(target.href);
    return { action: "deny" };
  });
  window.once("ready-to-show", () => window?.show());
  window.on("closed", () => { window = undefined; });
  await window.loadURL(origin);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(async () => {
    function requireWorkspace(event) {
      const sender = event.senderFrame;
      if (!window || event.sender !== window.webContents || sender?.parent ||
          !sender?.url.startsWith(origin + "/")) {
        throw new Error("This request must come from the warehouse window.");
      }
    }
    ipcMain.handle("warehouse:render-view", (event, model) => {
      requireWorkspace(event);
      return renderWarehouse(window, model);
    });
    ipcMain.handle("warehouse:save-portable", async (event, filename, bytes) => {
      requireWorkspace(event);
      if (typeof filename !== "string" || !/^[a-z0-9_-]{1,75}\.cscswarehouse$/i.test(filename) ||
          !(bytes instanceof ArrayBuffer) || !bytes.byteLength || bytes.byteLength > 32 * 1024 * 1024)
        throw new Error("Choose a warehouse file up to 32 MB.");
      const result = await dialog.showSaveDialog(window, {
        title: "Export Warehouse",
        defaultPath: join(app.getPath("documents"), filename),
        filters: [{ name: "CSCS Warehouse", extensions: ["cscswarehouse"] }],
      });
      if (result.canceled || !result.filePath) return "canceled";
      const target = /\.cscswarehouse$/i.test(result.filePath) ? result.filePath : result.filePath + ".cscswarehouse";
      const folder = await mkdtemp(join(dirname(target), ".warehouse-export-"));
      const staging = join(folder, "warehouse");
      try {
        await writeFile(staging, Buffer.from(bytes), { mode: 0o600, flag: "wx" });
        await rename(staging, target);
      } finally {
        await unlink(staging).catch(() => undefined);
        await rmdir(folder).catch(() => undefined);
      }
      return "saved";
    });
    const updates = createUpdates(() => window);
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
      { label: "Workspace", submenu: [
        { label: "Render a GLB in Blender…", click: () => void renderWarehouse(window) },
        { label: "Show Local Data Folder", click: () => void shell.openPath(app.getPath("userData")) },
        { type: "separator" }, { role: "close" },
      ] },
      updates.menu, { role: "editMenu" }, { role: "windowMenu" },
    ]));
    await startWorkspace();
    await openWindow();
    updates.start();
  }).catch((error) => {
    dialog.showErrorBox("Warehouse Twin could not start", error.message);
    app.quit();
  });
  app.on("activate", () => {
    if (origin && !window) void openWindow();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("before-quit", () => {
    quitting = true;
    worker?.kill();
  });
}
