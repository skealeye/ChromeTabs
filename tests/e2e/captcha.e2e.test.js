const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startServer, launchApp, openPanes, inPane } = require('./helpers');

let srv, app, page;
before(async () => {
  srv = await startServer();
  ({ app, page } = await launchApp());
  await app.evaluate(({ ipcMain }) => {
    global.__flashes = 0;
    ipcMain.on('flash-frame', () => { global.__flashes += 1; });
  });
});
after(async () => {
  await app?.close();
  srv?.server.close();
});

const flashes = () => app.evaluate(() => global.__flashes);
const show = (i) => inPane(page, i, "document.getElementById('show').click()");
const hide = (i) => inPane(page, i, "document.getElementById('hide').click()");

test('captcha in a hidden pane is flagged, notified, and F2 jumps to it', async () => {
  await openPanes(page, `${srv.base}/captcha.html`, 3);
  await page.click('#view-tabs');
  await page.evaluate(() => window.CT.selectPane(0));
  const before = await flashes();

  await show(2);
  await page.waitForFunction(() => window.CT.panes[2].el.classList.contains('attention'), null, { timeout: 3000 });
  assert.strictEqual((await page.textContent('#attention')).trim(), '1 need attention');
  assert.ok(await page.isVisible('#attention'));
  assert.ok((await flashes()) > before, 'flash requested');
  assert.ok(!(await page.evaluate(() => window.CT.panes[0].el.classList.contains('attention'))));

  // F2 pressed while focus is inside pane 1 (routed through main's before-input-event).
  await page.evaluate(() => window.CT.panes[0].webview.sendInputEvent({ type: 'keyDown', keyCode: 'F2' }));
  await page.waitForFunction(() => window.CT.currentPane() === 2, null, { timeout: 3000 });
  assert.strictEqual(await page.evaluate(() => window.CT.view()), 'tabs');

  await hide(2);
  await page.waitForFunction(() => !window.CT.panes[2].el.classList.contains('attention'), null, { timeout: 3000 });
  assert.ok(!(await page.isVisible('#attention')));
});

test('captcha on another grid page marks that page and F2 crosses pages', async () => {
  await page.click('#view-grid');
  await openPanes(page, `${srv.base}/captcha.html`, 30);
  assert.strictEqual(await page.evaluate(() => window.CT.currentPage()), 0);

  await show(27);
  await page.waitForFunction(() => document.querySelectorAll('#page-dots .dot')[1].classList.contains('attention'), null, { timeout: 3000 });
  assert.ok(!(await page.evaluate(() => document.querySelectorAll('#page-dots .dot')[0].classList.contains('attention'))));

  await page.keyboard.press('F2');
  assert.strictEqual(await page.evaluate(() => window.CT.currentPane()), 27);
  assert.strictEqual(await page.evaluate(() => window.CT.view()), 'tabs');
});

test('solving the captcha on screen auto-advances to the next one', async () => {
  await openPanes(page, `${srv.base}/captcha.html`, 4);
  await page.click('#view-tabs');
  await show(1);
  await show(3);
  await page.waitForFunction(() => window.CT.panes.filter((p) => p.attention).length === 2, null, { timeout: 3000 });
  await page.evaluate(() => window.CT.selectPane(1));

  await hide(1);
  await page.waitForFunction(() => window.CT.currentPane() === 3, null, { timeout: 3000 });

  // Last one solved: nothing left, so it stays put.
  await hide(3);
  await page.waitForFunction(() => !window.CT.panes[3].attention, null, { timeout: 3000 });
  await new Promise((r) => setTimeout(r, 300));
  assert.strictEqual(await page.evaluate(() => window.CT.currentPane()), 3);
});

test('a captcha clearing off screen does not move you', async () => {
  await openPanes(page, `${srv.base}/captcha.html`, 3);
  await page.click('#view-tabs');
  await show(1);
  await show(2);
  await page.waitForFunction(() => window.CT.panes.filter((p) => p.attention).length === 2, null, { timeout: 3000 });
  await page.evaluate(() => window.CT.selectPane(0));
  await hide(1);
  await page.waitForFunction(() => !window.CT.panes[1].attention, null, { timeout: 3000 });
  await new Promise((r) => setTimeout(r, 300));
  assert.strictEqual(await page.evaluate(() => window.CT.currentPane()), 0);
});

test('re-open clears attention', async () => {
  await openPanes(page, `${srv.base}/captcha.html`, 2);
  assert.ok(!(await page.isVisible('#attention')));
});

test('a challenge opened in a small grid tile grows to full size when maximized', async () => {
  await page.click('#view-grid');
  await openPanes(page, `${srv.base}/captcha-small.html`, 25);
  await show(0);
  await page.waitForFunction(() => window.CT.panes[0].attention, null, { timeout: 3000 });
  // Visible [w, h] of the challenge's scroll box, once it matches what we wait for.
  const box = async (ok) => {
    const end = Date.now() + 3000;
    for (;;) {
      const s = await inPane(page, 0, "(() => { const b = document.getElementById('box'); return [b.clientWidth, b.clientHeight]; })()");
      if (ok(s) || Date.now() > end) return s;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const small = await box(() => true);
  assert.ok(small[1] < 480, `opened clipped to the tile (${small})`);

  await page.keyboard.press('F2');
  await page.waitForFunction(() => window.CT.view() === 'tabs', null, { timeout: 3000 });
  // The iframe grows to its content (Verify included) and the box shows all of it.
  const H = 480 + 4 + 42 + 13; // payload + Verify button and its margins
  assert.deepStrictEqual(await box((s) => s[1] === H), [300, H], 'whole challenge, no scrollbars');
  assert.ok(await inPane(page, 0, 'verifyFits()'), 'Verify fully visible');

  // Content grows without reCAPTCHA resizing the iframe: it follows.
  await inPane(page, 0, 'showError()');
  assert.deepStrictEqual(await box((s) => s[1] === H + 22), [300, H + 22]);
  assert.ok(await inPane(page, 0, 'verifyFits()'));

  // A new round: reCAPTCHA writes its own height again; it is grown again, without a fight.
  await inPane(page, 0, 'newRound()');
  assert.deepStrictEqual(await box((s) => s[1] === H), [300, H]);
  await new Promise((r) => setTimeout(r, 1500));
  assert.strictEqual(await inPane(page, 0, "document.querySelector('#box iframe').style.height"), `${H}px`, 'stays put');

  // Back to the grid: it fits the tile again, as reCAPTCHA itself would size it.
  await page.click('#view-grid');
  const back = await box((s) => s[1] < 480);
  assert.ok(back[1] < 480, `shrinks back to the tile (${back})`);
});
