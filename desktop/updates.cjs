const { Notification, app, dialog, net, shell } = require("electron");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { gt, rcompare, valid } = require("semver");

const releases = "https://github.com/shreyasboddani/CSCS-Warehouse-Twin-Desktop/releases";
const releaseApi = "https://api.github.com/repos/shreyasboddani/CSCS-Warehouse-Twin-Desktop/releases";
const interval = 4 * 60 * 60 * 1000;

function latestRelease(entries, current, platform, arch) {
  const extension = platform === "darwin" ? ".dmg" : ".exe";
  return entries.flatMap((entry) => {
    const version = valid(entry.tag_name);
    if (entry.draft || !version || !gt(version, current)) return [];
    const compatible = entry.assets?.some(({ name, state }) =>
      state === "uploaded" && name.includes(`-${arch}`) && name.endsWith(extension));
    return compatible ? [{ version, url: releases + "/tag/" + encodeURIComponent(entry.tag_name) }] : [];
  }).sort((a, b) => rcompare(a.version, b.version))[0];
}

function createUpdates(getWindow) {
  const supported = process.platform === "darwin" || process.platform === "win32";
  const packaged = app.isPackaged && supported;
  const signed = packaged && require(join(app.getAppPath(), "package.json")).warehouseSignedUpdates === true
    && existsSync(join(process.resourcesPath, "app-update.yml"));
  const updater = signed ? require("electron-updater").autoUpdater : null;
  let currentCheck;
  let downloaded = false;
  let lastNotice = "";

  if (updater) {
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    // The preview and stable release names differ. Full downloads avoid stale delta metadata.
    updater.disableDifferentialDownload = true;
    updater.on("error", () => {});
    updater.on("update-downloaded", ({ version }) => {
      downloaded = true;
      if (Notification.isSupported()) {
        new Notification({ title: "Warehouse Twin update ready", body: `Version ${version} will install when you quit.` }).show();
      }
    });
  }

  function message(options) {
    const window = getWindow();
    return window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
  }

  function check() {
    if (currentCheck) return currentCheck;
    currentCheck = (async () => {
      if (!packaged) return { kind: "development" };
      if (updater) {
        if (downloaded) return { kind: "ready" };
        const result = await updater.checkForUpdates();
        if (!result?.isUpdateAvailable) return { kind: "current" };
        await result.downloadPromise;
        return { kind: downloaded ? "ready" : "current" };
      }
      const response = await net.fetch(releaseApi + "?per_page=20", {
        signal: AbortSignal.timeout(15000),
        redirect: "error",
        headers: { Accept: "application/vnd.github+json", "User-Agent": "CSCS-Warehouse-Twin" },
      });
      if (!response.ok) throw new Error("Release lookup failed.");
      const newer = latestRelease(await response.json(), app.getVersion(), process.platform, process.arch);
      return newer ? { kind: "download", ...newer } : { kind: "current" };
    })().finally(() => { currentCheck = undefined; });
    return currentCheck;
  }

  async function checkAndReport(manual = false) {
    try {
      const result = await check();
      if (result.kind === "download") {
        if (!manual && lastNotice !== result.version && Notification.isSupported()) {
          lastNotice = result.version;
          const notification = new Notification({
            title: "Warehouse Twin update available",
            body: `Version ${result.version} is ready to download.`,
          });
          notification.on("click", () => void shell.openExternal(result.url));
          notification.show();
        }
        if (manual) {
          const action = await message({ type: "info", message: `Version ${result.version} is available`,
            detail: "Install the newer build from GitHub. Your workspace data stays on your computer.",
            buttons: ["Open download page", "Later"], cancelId: 1 });
          if (action.response === 0) await shell.openExternal(result.url);
        }
      } else if (manual && result.kind === "ready") {
        const action = await message({ type: "info", message: "An update is ready to install",
          detail: "Finish your work before restarting. The update will also install the next time you quit.",
          buttons: ["Restart and install", "Later"], cancelId: 1, defaultId: 1 });
        if (action.response === 0) updater.quitAndInstall();
      } else if (manual) {
        await message({ type: "info", message: result.kind === "development" ? "Updates are available in the packaged app" : "Warehouse Twin is up to date",
          detail: `Installed version ${app.getVersion()}.` });
      }
    } catch {
      if (manual) await message({ type: "info", message: "Could not check for updates", detail: "Check your internet connection and try again." });
    }
  }

  return {
    menu: {
      label: "Updates", submenu: [
        { label: "Check for Updates…", click: () => void checkAndReport(true) },
        { label: "Open Download Page", click: () => void shell.openExternal(releases) },
      ],
    },
    start() {
      if (!packaged) return;
      setTimeout(() => void checkAndReport(), 12000).unref();
      setInterval(() => void checkAndReport(), interval).unref();
    },
  };
}

module.exports = { createUpdates, latestRelease };
