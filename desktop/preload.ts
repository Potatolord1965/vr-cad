import { contextBridge, ipcRenderer } from "electron";
import type { DesktopApi } from "../src/link/desktop";

const api: DesktopApi = {
  link: {
    start: () => ipcRenderer.invoke("link:start"),
    stop: () => ipcRenderer.invoke("link:stop"),
    send: (message) => ipcRenderer.send("link:send", message),
    sendMesh: (packed) => ipcRenderer.send("link:mesh", packed),
    onStatus: (fn) => { ipcRenderer.on("link:status", (_event, status) => fn(status)); },
    onMessage: (fn) => { ipcRenderer.on("link:message", (_event, message) => fn(message)); },
  },
  files: {
    list: () => ipcRenderer.invoke("files:list"),
    read: (name) => ipcRenderer.invoke("files:read", name),
    write: (name, data) => ipcRenderer.invoke("files:write", name, data),
  },
};

contextBridge.exposeInMainWorld("desktop", api);
