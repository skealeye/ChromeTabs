// "Open in Chrome": copy one session's cookies and site storage into a new Chrome
// window with its own temporary profile, then open the session's page there.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

function findChrome(env = process.env) {
  const candidates = [
    env.CHROMETABS_CHROME,
    env.ProgramFiles && path.join(env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

const SAME_SITE = { no_restriction: 'None', lax: 'Lax', strict: 'Strict' };

// Electron cookie -> Chrome DevTools Protocol CookieParam.
function toCdpCookie(c) {
  const out = { name: c.name, value: c.value, path: c.path || '/', secure: Boolean(c.secure), httpOnly: Boolean(c.httpOnly) };
  const host = String(c.domain || '').replace(/^\./, '');
  if (c.hostOnly) out.url = `${c.secure ? 'https' : 'http'}://${host}${out.path}`;
  else out.domain = c.domain.startsWith('.') ? c.domain : `.${c.domain}`;
  if (SAME_SITE[c.sameSite]) out.sameSite = SAME_SITE[c.sameSite];
  if (!c.session && Number.isFinite(c.expirationDate)) out.expires = c.expirationDate;
  return out;
}

// Runs in the new Chrome page before the site's own scripts: put back the storage.
function storageScript(origin, local, sess) {
  return `(() => {
  if (location.origin !== ${JSON.stringify(origin)}) return;
  const put = (store, items) => { for (const [k, v] of Object.entries(items)) { try { store.setItem(k, v); } catch {} } };
  put(localStorage, ${JSON.stringify(local)});
  put(sessionStorage, ${JSON.stringify(sess)});
})();`;
}

const HANDOFF_ROOT = path.join(os.tmpdir(), 'ChromeTabs-handoff');

// Temporary profiles from earlier hand-offs, older than a day, are removed.
function cleanOldProfiles(now = Date.now()) {
  let names = [];
  try { names = fs.readdirSync(HANDOFF_ROOT); } catch { return; }
  for (const n of names) {
    const p = path.join(HANDOFF_ROOT, n);
    try {
      if (now - fs.statSync(p).mtimeMs > 24 * 3600 * 1000) fs.rmSync(p, { recursive: true, force: true });
    } catch { /* still in use */ }
  }
}

async function waitForFile(file, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const text = fs.readFileSync(file, 'utf8').trim();
      if (text.includes('\n')) return text;
    } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Chrome did not start');
}

function cdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) {
      const { resolve, reject } = pending.get(d.id);
      pending.delete(d.id);
      if (d.error) reject(new Error(d.error.message)); else resolve(d.result);
    } else if (d.method) listeners.forEach((l) => l(d));
  });
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', () => reject(new Error('could not connect to Chrome')));
  });
  return {
    opened,
    send: (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const msg = { id: ++id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      pending.set(msg.id, { resolve, reject });
      ws.send(JSON.stringify(msg));
    }),
    on: (fn) => listeners.push(fn),
    close: () => ws.close(),
  };
}

// wc: the session's webContents. Returns { userDataDir } once the page is open in Chrome.
async function openInChrome(wc, { env = process.env } = {}) {
  const chrome = findChrome(env);
  if (!chrome) throw new Error('Google Chrome was not found');
  const url = wc.getURL();
  const cookies = (await wc.session.cookies.get({})).map(toCdpCookie);
  let storage = { origin: null, local: {}, session: {} };
  try {
    storage = await wc.executeJavaScript(`({ origin: location.origin,
      local: Object.fromEntries(Object.entries(localStorage)),
      session: Object.fromEntries(Object.entries(sessionStorage)) })`);
  } catch { /* page has no storage access; cookies still go */ }

  cleanOldProfiles();
  const userDataDir = path.join(HANDOFF_ROOT, `${Date.now()}-${process.pid}`);
  fs.mkdirSync(userDataDir, { recursive: true });
  const extra = (env.CHROMETABS_CHROME_ARGS || '').split(' ').filter(Boolean);
  const child = spawn(chrome, [
    `--user-data-dir=${userDataDir}`, '--remote-debugging-port=0',
    '--no-first-run', '--no-default-browser-check', ...extra, 'about:blank',
  ], { detached: true, stdio: 'ignore' });
  child.unref();

  const [port, wsPath] = (await waitForFile(path.join(userDataDir, 'DevToolsActivePort'), 20000)).split('\n');
  const cdp = cdpClient(`ws://127.0.0.1:${port.trim()}${wsPath.trim()}`);
  await cdp.opened;
  try {
    if (cookies.length) await cdp.send('Storage.setCookies', { cookies });
    const { targetInfos } = await cdp.send('Target.getTargets');
    const pageTarget = targetInfos.find((t) => t.type === 'page');
    const targetId = pageTarget ? pageTarget.targetId : (await cdp.send('Target.createTarget', { url: 'about:blank' })).targetId;
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    let scriptId = null;
    if (storage.origin && storage.origin !== 'null') {
      ({ identifier: scriptId } = await cdp.send('Page.addScriptToEvaluateOnNewDocument',
        { source: storageScript(storage.origin, storage.local, storage.session) }, sessionId));
    }
    const loaded = new Promise((resolve) => {
      cdp.on((d) => { if (d.method === 'Page.loadEventFired' && d.sessionId === sessionId) resolve(); });
      setTimeout(resolve, 15000);
    });
    await cdp.send('Page.navigate', { url }, sessionId);
    await loaded;
    if (scriptId) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptId }, sessionId).catch(() => {});
    await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
  } finally {
    cdp.close();
  }
  return { userDataDir };
}

module.exports = { findChrome, toCdpCookie, storageScript, openInChrome, HANDOFF_ROOT };
