// Żelazna Kurtyna as a Windows program: a window of its own around the built game (../dist), which
// plays without the internet. The game's files are served by the app's own protocol, so saves
// (localStorage) stay in one place whatever folder the program is in.
//
// `--smoke=<folder>` starts a battle by itself, writes a picture and a report there and exits
// (0 when the battle ran), for the check on GitHub after every build. `--smoke-quality=ultra` picks
// the graphics preset, `--smoke-angle=d3d11-warp` draws through Direct3D as Windows does.

const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { gameFile, contentType } = require('./gameFiles.cjs');

const ORIGIN = 'kurtyna://gra';
const root = app.isPackaged ? path.join(process.resourcesPath, 'game') : path.join(__dirname, '..', 'dist');
const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const smokeDir = option('smoke') ? path.resolve(option('smoke')) : null;

app.setPath('userData', smokeDir ? path.join(smokeDir, 'profile') : path.join(app.getPath('appData'), 'ZelaznaKurtyna'));
// A laptop with two graphics cards must use the strong one.
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// The game needs nothing from the internet: no downloads of browser parts behind its back.
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-background-networking');
if (smokeDir) {
  // The machine of the check has no graphics card.
  app.commandLine.appendSwitch('use-angle', option('smoke-angle') ?? 'swiftshader');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
  app.commandLine.appendSwitch('disable-gpu-watchdog');
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'kurtyna', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

let win = null;

const stateFile = () => path.join(app.getPath('userData'), 'okno.json');

function readState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    return { fullscreen: s.fullscreen !== false };
  } catch {
    return { fullscreen: true };
  }
}

function writeState(state) {
  try {
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify(state));
  } catch {
    // the next start only forgets the window mode
  }
}

function toggleFullscreen() {
  if (!win) return;
  const fullscreen = !win.isFullScreen();
  win.setFullScreen(fullscreen);
  writeState({ fullscreen });
}

function serveGame() {
  protocol.handle('kurtyna', async (request) => {
    const file = gameFile(root, request.url);
    if (!file) return new Response('', { status: 404 });
    try {
      const body = await fs.promises.readFile(file);
      return new Response(body, { headers: { 'content-type': contentType(file), 'content-length': String(body.byteLength) } });
    } catch {
      return new Response('', { status: 404 });
    }
  });
}

function openWindow() {
  win = new BrowserWindow({
    width: smokeDir ? 1024 : 1600,
    height: smokeDir ? 640 : 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    fullscreen: !smokeDir && readState().fullscreen,
    backgroundColor: '#101210',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => {
    win = null;
  });

  const web = win.webContents;
  // Links of the authors' list open in the browser; the window itself never leaves the game.
  web.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  web.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${ORIGIN}/`)) event.preventDefault();
  });
  web.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return;
    if (input.key === 'F11' || (input.key === 'Enter' && input.alt)) {
      event.preventDefault();
      toggleFullscreen();
    } else if (input.key === 'F12' && !app.isPackaged) web.toggleDevTools();
  });
  web.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || !win) return;
    if (smokeDir) {
      console.error('render-process-gone', details.reason);
      app.exit(1);
      return;
    }
    const again = dialog.showMessageBoxSync(win, {
      type: 'error',
      title: 'Żelazna Kurtyna',
      message: 'Gra przestała działać.',
      detail: 'Zapisane gry są bezpieczne. Jeśli to się powtarza, wybierz niższą grafikę w menu.',
      buttons: ['Uruchom ponownie', 'Zamknij'],
      defaultId: 0,
      cancelId: 1,
    });
    if (again === 0) win.loadURL(`${ORIGIN}/index.html`);
    else app.quit();
  });
  if (smokeDir) void require('./smoke.cjs').run(win, smokeDir, `${ORIGIN}/index.html`, option('smoke-quality') ?? 'minimal');
  else void win.loadURL(`${ORIGIN}/index.html`);
}

if (!smokeDir && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  ipcMain.on('quit', () => app.quit());
  ipcMain.on('toggle-fullscreen', toggleFullscreen);
  app.on('window-all-closed', () => app.quit());
  // No menu: its shortcuts (Ctrl+R, Ctrl+W) would throw a battle away.
  Menu.setApplicationMenu(null);
  void app.whenReady().then(() => {
    // it would download its dictionaries
    session.defaultSession.setSpellCheckerEnabled(false);
    serveGame();
    openWindow();
  });
}
