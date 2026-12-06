// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION for Windows: serves the app from app:// with cross-origin isolation so threaded cores (PSP, 3DS) can run
const { app, BrowserWindow, protocol, net, shell, ipcMain, dialog } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch (e) { autoUpdater = null; }

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const ROOT = path.join(__dirname, '..', 'www');

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 420, minHeight: 520,
    backgroundColor: '#1d6463', title: 'SA LINK STATION', autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.js') },
  });
  win.loadURL('app://salink/index.html');
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (/^https?:/.test(url)) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });
}

app.whenReady().then(() => {
  protocol.handle('app', async (req) => {
    let p = decodeURIComponent(new URL(req.url).pathname);
    if (p === '/' || p === '') p = '/index.html';
    const file = path.normalize(path.join(ROOT, p));
    if (!file.startsWith(ROOT)) return new Response('Not found', { status: 404 });
    try {
      const res = await net.fetch(pathToFileURL(file).toString());
      const headers = new Headers(res.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      if (file.endsWith('.wasm')) headers.set('Content-Type', 'application/wasm');
      return new Response(res.body, { status: res.status, headers });
    } catch (e) {
      return new Response('Not found', { status: 404 });
    }
  });
  setupUpdates();
  createWindow();
});

// ---------- updates ----------
// New versions download by themselves; the app's pages show it happening (offline.js) and, once one is
// ready, the player is asked whether to restart now. Otherwise it installs when SA LINK STATION closes.
let upd = { status: 'idle' };
const buildOf = (v) => String(v || '').split('.').pop();
function setUpd(s) {
  upd = Object.assign({ current: buildOf(app.getVersion()) }, s);
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('salink:update', upd);
}
function checkUpdates() {
  if (autoUpdater && app.isPackaged && !['downloading', 'ready'].includes(upd.status)) autoUpdater.checkForUpdates().catch(() => {});
  return upd;
}
let asked = '';
async function askRestart() {
  if (asked === upd.version) return;
  asked = upd.version;
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  const r = await dialog.showMessageBox(win, {
    type: 'info', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1, title: 'Update ready',
    message: `SA LINK STATION build ${upd.version} is ready`,
    detail: 'Restart to start using it. Your games, saves and settings stay. If you choose Later, it installs when you close SA LINK STATION.',
  });
  if (r.response === 0) autoUpdater.quitAndInstall(true, true);
}
function setupUpdates() {
  ipcMain.handle('salink:update:state', () => upd);
  ipcMain.handle('salink:update:check', () => checkUpdates());
  ipcMain.handle('salink:update:install', () => {
    if (upd.status !== 'ready' || !autoUpdater) return false;
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
    return true;
  });
  if (!autoUpdater || !app.isPackaged) { setUpd({ status: 'unavailable' }); return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => { if (!['downloading', 'ready'].includes(upd.status)) setUpd({ status: 'checking' }); });
  autoUpdater.on('update-available', (i) => setUpd({ status: 'downloading', version: buildOf(i && i.version), percent: 0 }));
  autoUpdater.on('update-not-available', () => setUpd({ status: 'current', checked: Date.now() }));
  autoUpdater.on('download-progress', (p) => setUpd({ status: 'downloading', version: upd.version, percent: Math.round((p && p.percent) || 0) }));
  autoUpdater.on('update-downloaded', (i) => { setUpd({ status: 'ready', version: buildOf(i && i.version) }); askRestart(); });
  autoUpdater.on('error', (e) => {
    if (upd.status === 'ready') return;
    setUpd({ status: 'error', message: String((e && e.message) || e).split('\n')[0].slice(0, 200) });
  });
  setUpd({ status: 'idle' });
  checkUpdates();
  setInterval(checkUpdates, 30 * 60 * 1000);
}
app.on('window-all-closed', () => app.quit());
