const { app, BrowserWindow, ipcMain, Menu, session, shell, webContents } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const { normalizeSettings, DEFAULT_SETTINGS } = require('./lib/settings');
const { openInChrome } = require('./lib/chrome-handoff');

// Look like plain Chrome: drop the Electron and app tokens from the UA.
const CLEAN_UA = app.userAgentFallback
  .replace(/\s?Electron\/\S+/i, '')
  .replace(/\s?chrometabs\/\S+/i, '');
app.userAgentFallback = CLEAN_UA;

// Panes get no camera/mic/location/notification prompts; only harmless ones pass.
const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write']);
function lockDownSession(s) {
  s.setPermissionRequestHandler((_wc, permission, cb) => cb(ALLOWED_PERMISSIONS.has(permission)));
  s.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
}
app.on('session-created', lockDownSession);

const WEB_URL = /^(https?:|about:blank)/i;
const PANE_PRELOAD = path.join(__dirname, 'pane-preload.js');
let win = null;
let assisting = false;

function paneHotkey(input) {
  if (input.type !== 'keyDown') return null;
  const k = input.key;
  if (input.control && !input.alt && /^[1-9]$/.test(k)) return 'ctrl+' + k;
  if (input.control && !input.shift && !input.alt && k.toLowerCase() === 'w') return 'ctrl+w';
  if (input.control && k === 'Tab') return input.shift ? 'ctrl+shift+tab' : 'ctrl+tab';
  if (k === 'F2') return 'f2';
  if (k === 'F12') return 'f12';
  if ((k === 'F3' || k === 'F4') && input.isAutoRepeat) return 'repeat';
  if (k === 'F3') return 'f3';
  if (k === 'F4') return 'f4';
  // Esc only stops click assist / drawing while active; otherwise pages keep their Esc.
  if (k === 'Escape' && assisting) return 'escape';
  return null;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 950,
    title: `ChromeTabs v${app.getVersion()}`,
    backgroundColor: '#15171c',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });
  // The app page itself never navigates or opens windows (e.g. a link dropped on the top bar).
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('page-title-updated', (e) => e.preventDefault());
  win.on('focus', () => win.flashFrame(false));
  win.webContents.on('will-attach-webview', (_e, prefs, params) => {
    // Panes get only our preload, no Node, and keep running when hidden.
    prefs.preload = PANE_PRELOAD;
    prefs.nodeIntegration = false;
    prefs.contextIsolation = true;
    prefs.backgroundThrottling = false;
    if (String(params.partition || '').startsWith('persist:')) params.partition = 'pane-fallback-' + Date.now();
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.on('web-contents-created', (_e, contents) => {
  if (contents.getType() !== 'webview') return;
  // New windows / target=_blank load in the same pane instead.
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) contents.loadURL(url);
    return { action: 'deny' };
  });
  // Only web pages: no mailto:/ms-settings:/custom-scheme launches into desktop apps.
  const blockNonWeb = (e) => { if (!WEB_URL.test(e.url)) e.preventDefault(); };
  contents.on('will-navigate', blockNonWeb);
  contents.on('will-frame-navigate', blockNonWeb);
  contents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r'))) {
      event.preventDefault();
      contents.reload();
      return;
    }
    const key = paneHotkey(input);
    if (key && win) {
      event.preventDefault();
      win.webContents.send('hotkey', key);
      return;
    }
    // Left/Right while focus is inside a frame in the page, such as a captcha challenge.
    // The pane preload only sees keys in the top page, so check here, unless the
    // person is typing in a field inside that frame.
    if (input.type === 'keyDown' && (input.key === 'ArrowLeft' || input.key === 'ArrowRight')
        && !input.control && !input.alt && !input.meta && !input.shift && win) {
      const frame = contents.focusedFrame;
      if (!frame || !frame.parent) return; // top page: pane-preload.js handles it
      const hotkey = input.key === 'ArrowRight' ? 'arrow-right' : 'arrow-left';
      frame.executeJavaScript(FRAME_EDITABLE_JS)
        .then((editable) => { if (!editable && win && !win.isDestroyed()) win.webContents.send('hotkey', hotkey); })
        .catch(() => {});
    }
  });
});

const FRAME_EDITABLE_JS = `(() => {
  const el = document.activeElement;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
})()`;

// settings.json lives next to ChromeTabs.bat. Edits are picked up while the app runs.
const SETTINGS_PATH = process.env.CHROMETABS_SETTINGS || path.join(__dirname, '..', 'settings.json');

function readSettings() {
  try {
    if (!fs.existsSync(SETTINGS_PATH)) {
      fs.writeFileSync(SETTINGS_PATH, `${JSON.stringify(DEFAULT_SETTINGS, null, 2)}\n`);
    }
    return { settings: normalizeSettings(JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'))), error: null };
  } catch (err) {
    return { settings: { ...DEFAULT_SETTINGS }, error: `settings.json has an error, using defaults (${err.message})` };
  }
}

ipcMain.on('get-settings', (e) => { e.returnValue = { ...readSettings(), path: SETTINGS_PATH }; });
ipcMain.on('save-settings', (_e, partial) => {
  const current = readSettings();
  if (current.error) return; // never overwrite a file the user is mid-edit on
  const next = normalizeSettings({ ...current.settings, ...partial });
  fs.writeFileSync(SETTINGS_PATH, `${JSON.stringify(next, null, 2)}\n`);
});
fs.watchFile(SETTINGS_PATH, { interval: 500 }, () => {
  if (win) win.webContents.send('settings', readSettings());
});

ipcMain.on('get-info', (e) => {
  e.returnValue = {
    version: app.getVersion(),
    userAgent: CLEAN_UA,
    panePreload: pathToFileURL(PANE_PRELOAD).href,
  };
});
// A pane asks how tall its reCAPTCHA challenge's content is (see refitChallenge in
// pane-preload.js). Read-only: one property of the challenge frame, no input.
ipcMain.handle('challenge-height', async (e, src) => {
  if (e.sender.getType() !== 'webview') return null;
  const isChallenge = (f) => /recaptcha/i.test(f.url) && /bframe/i.test(f.url);
  const frames = e.sender.mainFrame.framesInSubtree.filter(isChallenge);
  const frame = frames.find((f) => f.url === src) || frames[0];
  if (!frame) return null;
  try {
    const h = await frame.executeJavaScript('document.documentElement.scrollHeight');
    return Number.isFinite(h) ? h : null;
  } catch { return null; } // frame navigated or went away
});
ipcMain.on('assist-state', (_e, on) => { assisting = Boolean(on); });
// The Ko-fi button: open the fixed support page in the user's own browser (never a session).
const KOFI_URL = 'https://ko-fi.com/seankealey';
ipcMain.on('open-kofi', () => { shell.openExternal(KOFI_URL); });
// "Open in Chrome" on a session's header: copy that session's cookies and storage
// into a new Chrome window with a temporary profile. Only for this window's sessions.
ipcMain.handle('open-in-chrome', async (e, id) => {
  const wc = webContents.fromId(Number(id));
  if (!win || e.sender !== win.webContents || !wc || wc.getType() !== 'webview' || wc.hostWebContents !== win.webContents) {
    return { error: 'not a session of this window' };
  }
  try { return { ok: true, ...(await openInChrome(wc)) }; } catch (err) { return { error: err.message }; }
});
ipcMain.on('flash-frame', () => {
  if (win && !win.isFocused()) win.flashFrame(true);
});
ipcMain.on('drop-partition', (_e, partition) => {
  if (typeof partition === 'string' && !partition.startsWith('persist:')) {
    session.fromPartition(partition).clearStorageData().catch(() => {});
  }
});

app.whenReady().then(() => {
  // No default menu: its Ctrl+R / Ctrl+W would reload or close the whole app.
  Menu.setApplicationMenu(null);
  lockDownSession(session.defaultSession);
  createWindow();
});
app.on('window-all-closed', () => app.quit());
