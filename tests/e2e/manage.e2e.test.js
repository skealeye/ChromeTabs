const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, launchApp, openPanes, inPane } = require('./helpers');

let srv, app, page;
before(async () => {
  srv = await startServer();
  // Open in Chrome runs Chrome headless here, so no window pops up during tests.
  ({ app, page } = await launchApp({ CHROMETABS_CHROME_ARGS: '--headless=new' }));
});
after(async () => {
  await app?.close();
  srv?.server.close();
});

const nums = () => page.evaluate(() => window.CT.panes.map((p) => p.n));
const allReady = (n) => page.waitForFunction((n) => window.CT.panes.length === n && window.CT.panes.every((p) => p.ready), n, { timeout: 60000 });

test('+ Add keeps existing sessions and appends more, numbering on', async () => {
  await openPanes(page, `${srv.base}/session.html`, 3);
  const firstPartition = await page.evaluate(() => window.CT.panes[0].partition);
  await page.fill('#count', '2');
  await page.click('#add');
  await allReady(5);
  assert.deepStrictEqual(await nums(), [1, 2, 3, 4, 5]);
  assert.strictEqual(await page.evaluate(() => window.CT.panes[0].partition), firstPartition, 'old sessions untouched');
  const parts = await page.evaluate(() => window.CT.panes.map((p) => p.partition));
  assert.strictEqual(new Set(parts).size, 5, 'every session has its own partition');
});

test('× closes one session; the rest keep working', async () => {
  await openPanes(page, `${srv.base}/session.html`, 4);
  await page.click('#view-tabs');
  await page.evaluate(() => window.CT.selectPane(2));
  await page.locator('.pane.shown .icon.close').click();
  assert.deepStrictEqual(await nums(), [1, 2, 4]);
  assert.strictEqual(await page.evaluate(() => window.CT.currentPane()), 2);
  assert.strictEqual(await page.evaluate(() => document.querySelectorAll('#stage .pane').length), 3);

  // Clicking session 4's max button still targets session 4 after indexes shifted.
  await page.click('#view-grid');
  await page.locator('.pane').nth(2).locator('.icon.max').click();
  assert.strictEqual(await page.evaluate(() => window.CT.panes[window.CT.currentPane()].n), 4);
  assert.strictEqual(await page.evaluate(() => window.CT.view()), 'tabs');
});

test('Ctrl+W from inside a session and middle-click on a tab close sessions', async () => {
  await openPanes(page, `${srv.base}/session.html`, 4);
  await page.click('#view-tabs');
  await page.evaluate(() => window.CT.selectPane(0));
  await page.evaluate(() => window.CT.panes[0].webview.sendInputEvent({ type: 'keyDown', keyCode: 'W', modifiers: ['control'] }));
  await page.waitForFunction(() => window.CT.panes.length === 3, null, { timeout: 3000 });
  assert.deepStrictEqual(await nums(), [2, 3, 4]);

  await page.locator('#tabstrip .tab').nth(1).click({ button: 'middle' });
  assert.deepStrictEqual(await nums(), [2, 4]);

  // Closing the last ones leaves the empty state; Add then starts afresh at 1.
  await page.evaluate(() => { window.CT.closePane(window.CT.panes[0]); window.CT.closePane(window.CT.panes[0]); });
  assert.ok(await page.isVisible('#empty'));
  await page.fill('#count', '2');
  await page.click('#add');
  await allReady(2);
  assert.deepStrictEqual(await nums(), [1, 2]);
  assert.ok(await inPane(page, 1, 'document.readyState === "complete"'));
});

test('in Tabs view, Left/Right arrows step through sessions with wrap-around', async () => {
  await openPanes(page, `${srv.base}/session.html`, 3);
  await page.click('#view-tabs');
  await page.evaluate(() => window.CT.selectPane(2));
  const key = (k) => page.evaluate(([k]) => {
    const wv = window.CT.panes[window.CT.currentPane()].webview;
    wv.sendInputEvent({ type: 'keyDown', keyCode: k });
    wv.sendInputEvent({ type: 'keyUp', keyCode: k });
  }, [k]);
  const cur = () => page.evaluate(() => window.CT.currentPane());

  await key('Right'); // from inside the session
  await page.waitForFunction(() => window.CT.currentPane() === 0, null, { timeout: 3000 });
  await key('Left');
  await page.waitForFunction(() => window.CT.currentPane() === 2, null, { timeout: 3000 });

  // From the app chrome (tab strip focused).
  await page.locator('#tabstrip .tab').nth(1).focus();
  await page.keyboard.press('ArrowRight');
  assert.strictEqual(await cur(), 0); // 3 of 3 wraps to 1

  // Typing in a field inside the page keeps its arrows.
  await inPane(page, 0, "(() => { const i = document.createElement('input'); i.id = 'ti'; document.body.append(i); i.focus(); })()");
  await key('Left');
  await new Promise((r) => setTimeout(r, 300));
  assert.strictEqual(await cur(), 0);

  // Grid view ignores arrows.
  await page.click('#view-grid');
  await page.keyboard.press('ArrowRight');
  assert.strictEqual(await cur(), 0);
});

test('arrows still switch sessions while focus is inside a frame, like a captcha', async () => {
  await openPanes(page, `${srv.base}/iframe.html`, 3);
  await page.click('#view-tabs');
  await page.evaluate(() => window.CT.selectPane(1));
  const key = (k) => page.evaluate(([k]) => {
    const wv = window.CT.panes[window.CT.currentPane()].webview;
    wv.sendInputEvent({ type: 'keyDown', keyCode: k });
    wv.sendInputEvent({ type: 'keyUp', keyCode: k });
  }, [k]);
  const cur = () => page.evaluate(() => window.CT.currentPane());
  const focusInFrame = (i, id) => inPane(page, i,
    `(() => { const f = document.getElementById('f'); f.focus(); f.contentDocument.getElementById('${id}').focus(); return document.activeElement === f; })()`);

  assert.ok(await focusInFrame(1, 'b'));
  await key('Right');
  await page.waitForFunction(() => window.CT.currentPane() === 2, null, { timeout: 3000 });

  // Typing in a field inside the frame keeps its arrows.
  assert.ok(await focusInFrame(2, 't'));
  await key('Left');
  await new Promise((r) => setTimeout(r, 400));
  assert.strictEqual(await cur(), 2);  await page.click('#view-grid');
});

test('Open asks before replacing sessions that are already open', async () => {
  await openPanes(page, `${srv.base}/session.html`, 2);
  const before = await page.evaluate(() => window.CT.panes.map((p) => p.partition));
  let message = '';
  page.once('dialog', (d) => { message = d.message(); d.dismiss(); });
  await page.fill('#count', '3');
  await page.click('#open');
  assert.match(message, /2 sessions are already open/);
  assert.deepStrictEqual(await page.evaluate(() => window.CT.panes.map((p) => p.partition)), before, 'cancel keeps them');

  page.once('dialog', (d) => d.accept());
  await page.click('#open');
  await page.waitForFunction(() => window.CT.panes.length === 3, null, { timeout: 30000 });
  const after = await page.evaluate(() => window.CT.panes.map((p) => p.partition));
  assert.ok(after.every((p) => !before.includes(p)), 'accept replaces them');
});

const { findChrome } = require('../../src/lib/chrome-handoff');
test('Open in Chrome copies the session cookies and storage into a new Chrome', { skip: !findChrome() && 'Chrome not installed' }, async () => {
  await openPanes(page, `${srv.base}/session.html`, 2);
  await inPane(page, 1, "document.cookie = 'ct_test=hello; path=/'; localStorage.setItem('ct_ls', 'kept'); true");
  // Headless, so no window pops up during tests.
  const r = await page.evaluate(async () => {
    const btn = window.CT.panes[1].el.querySelector('.icon.chrome');
    btn.click();
    const end = Date.now() + 40000;
    while (!window.CT.panes[1].lastHandoff && Date.now() < end) await new Promise((res) => setTimeout(res, 100));
    return window.CT.panes[1].lastHandoff;
  });
  assert.ok(r && r.ok, JSON.stringify(r));
  const [port, wsPath] = fs.readFileSync(path.join(r.userDataDir, 'DevToolsActivePort'), 'utf8').trim().split('\n');
  const ws = new WebSocket(`ws://127.0.0.1:${port.trim()}${wsPath.trim()}`);
  await new Promise((res) => ws.addEventListener('open', res));
  let id = 0;
  const send = (method, params = {}, sessionId) => new Promise((res) => {
    const my = ++id;
    const onMsg = (m) => { const d = JSON.parse(m.data); if (d.id === my) { ws.removeEventListener('message', onMsg); res(d.result); } };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id: my, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  try {
    const { cookies } = await send('Storage.getCookies');
    assert.ok(cookies.some((c) => c.name === 'ct_test' && c.value === 'hello'), 'cookie copied');
    const { targetInfos } = await send('Target.getTargets');
    const t = targetInfos.find((x) => x.type === 'page');
    assert.ok(t.url.includes('session.html'), t.url);
    const { sessionId } = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    const v = await send('Runtime.evaluate', { expression: "localStorage.getItem('ct_ls')", returnByValue: true }, sessionId);
    assert.strictEqual(v.result.value, 'kept');
  } finally {
    await send('Browser.close').catch(() => {});
    ws.close();
  }
});

test('typing an address in one session header sends only that session there', async () => {
  await openPanes(page, `${srv.base}/session.html`, 3);
  const box = page.locator('.pane').nth(1).locator('input.url');
  await box.click();
  await box.fill(`${srv.base}/next.html`);
  await box.press('Enter');
  await page.waitForFunction(() => window.CT.panes[1].webview.getURL().includes('next.html'), null, { timeout: 10000 });
  const urls = await page.evaluate(() => window.CT.panes.map((p) => p.webview.getURL()));
  assert.ok(urls[0].includes('session.html') && urls[2].includes('session.html'), 'others untouched');
  assert.ok((await box.inputValue()).includes('next.html'));

  // Bad input is flagged and goes nowhere; Esc restores the real address.
  await box.click();
  await box.fill('not a url');
  await box.press('Enter');
  assert.ok(await box.evaluate((e) => e.classList.contains('bad')));
  await box.press('Escape');
  assert.ok((await box.inputValue()).includes('next.html'));
  assert.ok(await page.evaluate(() => window.CT.panes[1].webview.getURL().includes('next.html')));
});

test('F12 opens developer tools for the current session only', async () => {
  await openPanes(page, `${srv.base}/session.html`, 3);
  await page.click('#view-tabs');
  await page.evaluate(() => window.CT.selectPane(1));
  await page.evaluate(() => window.CT.panes[1].webview.sendInputEvent({ type: 'keyDown', keyCode: 'F12' }));
  await page.waitForFunction(() => window.CT.panes[1].webview.isDevToolsOpened(), null, { timeout: 5000 });
  assert.ok(!(await page.evaluate(() => window.CT.panes[0].webview.isDevToolsOpened())));
  await page.evaluate(() => window.CT.panes[1].webview.closeDevTools());
});
