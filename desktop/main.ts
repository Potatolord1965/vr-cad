import { app, BrowserWindow, ipcMain, net, protocol, session, shell } from "electron";
import { join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { Files } from "./files";
import { ScreenLink } from "./screen";
import { LinkServer } from "./server";
import type { LinkStatus } from "../src/link/desktop";

const PAGE = join(__dirname, "..", "dist");
const HOME = "app://vrcad/index.html";

// The headset must see the window also while something covers it.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

// Workers and WebAssembly do not load from file://.
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function servePage(): void {
  protocol.handle("app", (request) => {
    const path = normalize(join(PAGE, decodeURIComponent(new URL(request.url).pathname)));
    if (!path.startsWith(PAGE + sep)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(path).toString());
  });
}

function open(): void {
  const window = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1000, minHeight: 640,
    title: "VR CAD", backgroundColor: "#15181d", autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, "preload.cjs"), backgroundThrottling: false, spellcheck: false },
  });
  const contents = window.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event) => event.preventDefault());

  const tell = (channel: string, data: unknown) => { if (!contents.isDestroyed()) contents.send(channel, data); };
  const status = (error?: string) => tell("link:status", {
    on: server.on, connected: server.connected, code: server.code, addresses: server.addresses(), error,
  } satisfies LinkStatus);

  const screen = new ScreenLink(
    contents,
    () => window.getContentSize() as [number, number],
    (seq, width, height, jpeg) => server.sendFrame(seq, width, height, jpeg),
  );
  const server = new LinkServer({
    status,
    connected: () => { void screen.start(); tell("link:message", { t: "connected" }); },
    disconnected: () => { screen.stop(); tell("link:message", { t: "disconnected" }); },
    frameShown: (seq) => screen.shown(seq),
    message: (message) => {
      if (message.t === "pointer") screen.pointer(message);
      else if (message.t === "key") screen.key(message);
      else tell("link:message", message);
    },
  });
  const startLink = async () => {
    try {
      const { VRCAD_TCP, VRCAD_UDP } = process.env;
      await server.start(VRCAD_TCP ? Number(VRCAD_TCP) : undefined, VRCAD_UDP ? Number(VRCAD_UDP) : undefined);
    } catch (error) {
      status(`Could not start: ${(error as Error).message}`);
    }
  };
  if (process.env.VRCAD_CODE) server.code = process.env.VRCAD_CODE; // these are for tests

  if (process.env.VRCAD_LINK) contents.once("did-finish-load", () => void startLink());

  const files = new Files(process.env.VRCAD_FOLDER ?? join(app.getPath("documents"), "VR CAD"));
  ipcMain.handle("link:start", startLink);
  ipcMain.handle("link:stop", () => server.stop());
  ipcMain.on("link:send", (_event, message) => server.send(message));
  ipcMain.on("link:mesh", (_event, packed) => server.sendPacked(packed));
  ipcMain.handle("files:list", () => files.list());
  ipcMain.handle("files:read", (_event, name) => files.read(name));
  ipcMain.handle("files:write", (_event, name, data) => files.write(name, data));

  window.on("closed", () => server.stop());
  void window.loadURL(HOME);
}

// Two copies would fight over the port and the autosaved document.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  void app.whenReady().then(() => {
    session.defaultSession.setSpellCheckerEnabled(false); // would download dictionaries
    servePage();
    open();
  });
  app.on("window-all-closed", () => app.quit());
}
