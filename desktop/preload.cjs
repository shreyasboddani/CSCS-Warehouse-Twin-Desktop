const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("warehouseDesktop", {
  renderView: (model) => ipcRenderer.invoke("warehouse:render-view", model),
});
