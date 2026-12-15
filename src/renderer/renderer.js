/* global CTLib */
(() => {
  const { normalizeUrl, clampCount, WARN_COUNT, gridDims, pageCount, pageOf, PAGE_SIZE, staggerDelays } = CTLib;
  const $ = (id) => document.getElementById(id);
  const stage = $('stage');
  const GAP = 4;

  let panes = [];
  let view = 'grid';
  let page = 0;
  let current = 0;
  let openId = 0;
  let nextN = 0; // session numbers keep counting up within an Open, even after closes
  // Unique per app-page load, so a reload can never hand out an old session.
  const launchId = crypto.randomUUID().slice(0, 8);

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function createPane(url) {
    const n = ++nextN;
    const partition = `pane-${launchId}-${openId}-${n}`;
    const root = el('div', 'pane');
    const head = el('div', 'pane-head');
    const num = el('span', 'num', String(n));
    const back = el('button', 'icon', '←');
    back.title = 'Back';
    const reload = el('button', 'icon', '⟳');
    reload.title = 'Reload';
    // Address box: shows the current URL; click it, type, Enter to force this session there.
    const urlText = el('input', 'url');
    urlText.type = 'text';
    urlText.spellcheck = false;
    urlText.value = url;
    urlText.title = 'Click to type an address for this session, then Enter (Esc cancels)';
    const max = el('button', 'icon max', '⤢');
    max.title = 'Maximize';
    const chrome = el('button', 'icon chrome', '↗');
    chrome.title = 'Open this session in Chrome (copies its cookies and sign-in)';
    const close = el('button', 'icon close', '×');
    close.title = 'Close this session (Ctrl+W)';
    head.append(num, back, reload, urlText, chrome, max, close);

    const webview = document.createElement('webview');
    webview.setAttribute('partition', partition);
    webview.setAttribute('useragent', window.app.userAgent);
    webview.setAttribute('allowpopups', '');
    webview.setAttribute('src', url);
    root.append(head, webview);

    const pane = { el: root, webview, n, partition, ready: false, attention: false, through: false, baseUrl: null, regions: [], assisting: false, urlText, max };
    webview.addEventListener('dom-ready', () => { pane.ready = true; });
    const onNav = (e) => { if (document.activeElement !== urlText) urlText.value = e.url; };
    const shownUrl = () => { try { return webview.getURL() || url; } catch { return url; } };
    urlText.addEventListener('focus', () => urlText.select());
    urlText.addEventListener('blur', () => { urlText.classList.remove('bad'); urlText.value = shownUrl(); });
    urlText.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing here never triggers app hotkeys
      if (e.key === 'Escape') { urlText.value = shownUrl(); webview.focus(); return; }
      if (e.key !== 'Enter') return;
      const target = normalizeUrl(urlText.value);
      if (!target) { urlText.classList.add('bad'); return; }
      urlText.classList.remove('bad');
      urlText.value = target;
      webview.loadURL(target).catch(() => { /* aborted by a redirect, or blocked */ });
      webview.focus();
    });
    webview.addEventListener('did-navigate', onNav);
    webview.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) onNav(e); });
    back.addEventListener('click', () => { if (webview.canGoBack()) webview.goBack(); });
    reload.addEventListener('click', () => webview.reload());
    // Toggle: maximize into Tabs view, or go back to the grid page this pane is on.
    // Panes can be closed, so look the index up each time rather than capturing it.
    max.addEventListener('click', () => { setView(view === 'tabs' ? 'grid' : 'tabs'); selectPane(panes.indexOf(pane)); });
    close.addEventListener('click', (e) => { e.stopPropagation(); closePane(pane); });
    chrome.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (chrome.disabled) return;
      chrome.disabled = true;
      chrome.textContent = '…';
      const r = await window.app.openInChrome(webview.getWebContentsId());
      pane.lastHandoff = r;
      chrome.disabled = false;
      chrome.textContent = r && r.ok ? '✓' : '!';
      chrome.classList.toggle('bad', !(r && r.ok));
      chrome.title = r && r.ok ? 'Opened in Chrome. Click to open again.' : `Could not open in Chrome: ${r && r.error}`;
      setTimeout(() => { chrome.textContent = '↗'; chrome.classList.remove('bad'); }, r && r.ok ? 2000 : 6000);
    });
    head.addEventListener('mousedown', (e) => {
      if (e.target === close || !panes.includes(pane)) return;
      current = panes.indexOf(pane); markCurrent(); if (window.CT.onSelect) window.CT.onSelect(pane);
    });
    webview.addEventListener('focus', () => {
      if (!panes.includes(pane)) return;
      current = panes.indexOf(pane);
      markCurrent();
    });
    webview.addEventListener('ipc-message', (e) => { if (e.channel === 'arrow') stepTab(e.args[0]); });
    if (window.CT.onPaneCreated) window.CT.onPaneCreated(pane);
    return pane;
  }

  // Reads the URL and count boxes; returns null (after showing why) if they won't do.
  function readForm(keep, replacing = 0) {
    const url = normalizeUrl($('url').value);
    if (!url) { $('error').hidden = false; return null; }
    $('error').hidden = true;
    $('url').value = url;
    const count = clampCount($('count').value);
    $('count').value = String(count);
    const total = keep + count;
    if (replacing && !confirm(
      `${replacing} session${replacing === 1 ? ' is' : 's are'} already open.

Open closes ${replacing === 1 ? 'it' : 'them'}, including any sign-ins and queue spots, and starts ${count} new one${count === 1 ? '' : 's'}. ` +
      `To keep them and add more, use + Add instead.

Close them and open new sessions?`)) return null;
    if (total > WARN_COUNT && !confirm(
      `This will make ${total} sessions.

Each session is a live browser using roughly 100–200 MB of RAM, ` +
      `so ${total} could use about ${Math.round(total * 0.1)}–${Math.round(total * 0.2)} GB and slow or freeze your PC.

Continue?`)) return null;
    return { url, count };
  }

  function addPanes(url, count) {
    for (let i = 0; i < count; i++) {
      const p = createPane(url);
      panes.push(p);
      stage.append(p.el);
    }
    layout();
    if (window.CT.onPanesChanged) window.CT.onPanesChanged();
  }

  // Open replaces the current set with fresh sessions.
  function openAll() {
    const f = readForm(0, panes.length);
    if (!f) return;
    closeAll();
    openId += 1;
    nextN = 0;
    addPanes(f.url, f.count);
  }

  // Add keeps the current sessions and appends more.
  function addMore() {
    const f = readForm(panes.length);
    if (!f) return;
    if (!panes.length) { openId += 1; nextN = 0; }
    const firstNew = panes.length;
    addPanes(f.url, f.count);
    if (view === 'grid') setPage(pageOf(firstNew));
  }

  function closePane(pane) {
    const i = panes.indexOf(pane);
    if (i < 0) return;
    if (pane.assisting && window.CT.assist) window.CT.assist.stop('stopped (session closed)');
    pane.el.remove();
    window.app.dropPartition(pane.partition);
    panes.splice(i, 1);
    if (i < current || current >= panes.length) current = Math.max(0, current - 1);
    layout();
    if (window.CT.onPanesChanged) window.CT.onPanesChanged();
    if (panes[current]) {
      if (view === 'tabs') panes[current].webview.focus();
      if (window.CT.onSelect && view === 'tabs') window.CT.onSelect(panes[current]);
    }
  }

  function closeAll() {
    for (const p of panes) {
      p.el.remove();
      window.app.dropPartition(p.partition);
    }
    panes = [];
    current = 0;
    page = 0;
    layout();
    if (window.CT.onPanesChanged) window.CT.onPanesChanged();
  }

  function reloadAll() {
    const list = panes.slice();
    staggerDelays(list.length).forEach((d, i) => {
      setTimeout(() => { if (panes.includes(list[i])) list[i].webview.reload(); }, d);
    });
  }

  function place(p, x, y, w, h) {
    const s = p.el.style;
    s.left = `${x}px`; s.top = `${y}px`; s.width = `${w}px`; s.height = `${h}px`;
  }

  // Panes are never detached or display:none'd, so their pages keep running.
  function layout() {
    $('empty').hidden = panes.length > 0;
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    const shown = new Set();
    if (view === 'grid') {
      page = Math.min(page, pageCount(panes.length) - 1);
      const start = page * PAGE_SIZE;
      const onPage = panes.slice(start, start + PAGE_SIZE);
      const { cols, rows } = gridDims(onPage.length, W, H);
      const tw = (W - GAP * (cols - 1)) / cols;
      const th = (H - GAP * (rows - 1)) / rows;
      onPage.forEach((p, k) => {
        place(p, (k % cols) * (tw + GAP), Math.floor(k / cols) * (th + GAP), tw, th);
        shown.add(p);
      });
    } else if (panes[current]) {
      place(panes[current], 0, 0, W, H);
      shown.add(panes[current]);
    }
    for (const p of panes) {
      if (!shown.has(p)) place(p, 0, 0, W, H);
      p.el.classList.toggle('shown', shown.has(p));
      p.max.textContent = view === 'tabs' ? '⤡' : '⤢';
      p.max.title = view === 'tabs' ? 'Back to grid' : 'Maximize';
    }
    markCurrent();
    renderPager();
    renderTabstrip();
  }

  function markCurrent() {
    panes.forEach((p, i) => p.el.classList.toggle('current', i === current));
    document.querySelectorAll('#tabstrip button').forEach((b, i) => b.classList.toggle('on', i === current));
  }

  function renderPager() {
    const pc = pageCount(panes.length);
    $('pager').hidden = view !== 'grid' || pc <= 1;
    $('page-label').textContent = `Page ${page + 1}/${pc}`;
    const dots = $('page-dots');
    dots.replaceChildren();
    for (let k = 0; k < pc; k++) {
      const d = el('button', 'dot');
      d.title = `Page ${k + 1}`;
      d.classList.toggle('on', k === page);
      d.classList.toggle('attention', panes.slice(k * PAGE_SIZE, (k + 1) * PAGE_SIZE).some((p) => p.attention));
      d.classList.toggle('through', panes.slice(k * PAGE_SIZE, (k + 1) * PAGE_SIZE).some((p) => p.through));
      d.addEventListener('click', () => setPage(k));
      dots.append(d);
    }
  }

  function renderTabstrip() {
    const strip = $('tabstrip');
    strip.hidden = view !== 'tabs' || panes.length === 0;
    if (strip.hidden) return;
    strip.replaceChildren(...panes.map((p, i) => {
      const b = el('button', 'tab', String(p.n));
      b.classList.toggle('on', i === current);
      b.classList.toggle('attention', p.attention);
      b.classList.toggle('through', p.through);
      b.title = 'Middle-click to close';
      b.addEventListener('click', () => selectPane(i));
      b.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); closePane(p); } });
      return b;
    }));
  }

  function setView(v) {
    view = v === 'tabs' ? 'tabs' : 'grid';
    $('view-grid').classList.toggle('on', view === 'grid');
    $('view-tabs').classList.toggle('on', view === 'tabs');
    // The tab strip changes the stage height, so show/hide it before laying out.
    renderTabstrip();
    layout();
  }

  function setPage(p) {
    page = Math.max(0, Math.min(pageCount(panes.length) - 1, p));
    layout();
  }

  function selectPane(i) {
    if (!panes[i]) return;
    current = i;
    page = pageOf(i);
    layout();
    panes[i].webview.focus();
    if (window.CT.onSelect) window.CT.onSelect(panes[i]);
  }

  // Tabs view: step to the next/previous session, wrapping around.
  function stepTab(dir) {
    if (view !== 'tabs' || !panes.length) return;
    selectPane((current + dir + panes.length) % panes.length);
  }

  function handleHotkey(key) {
    if (!panes.length) return;
    if (key === 'f3' || key === 'f4' || key === 'escape') return window.CT.onKey && window.CT.onKey(key);
    const m = /^ctrl\+([1-9])$/.exec(key);
    if (m) return selectPane(Number(m[1]) - 1);
    if (key === 'ctrl+tab') return selectPane((current + 1) % panes.length);
    if (key === 'ctrl+shift+tab') return selectPane((current - 1 + panes.length) % panes.length);
    if (key === 'f2' && window.CT.onF2) return window.CT.onF2();
    if (key === 'ctrl+w') return closePane(panes[current]);
    // Developer tools for the current session, in their own window (to read page errors).
    if (key === 'arrow-right') return stepTab(1);
    if (key === 'arrow-left') return stepTab(-1);
    if (key === 'f12') return panes[current] && panes[current].webview.openDevTools();
    if (window.CT.onKey) return window.CT.onKey(key);
  }

  window.CT = {
    get panes() { return panes; },
    selectPane, closePane, setView, setPage, layout, renderPager, renderTabstrip,
    currentPane: () => current,
    currentPage: () => page,
    view: () => view,
    handleHotkey,
    onPaneCreated: null,
    onPanesChanged: null,
    onF2: null,
    onSelect: null,
    onKey: null,
  };

  document.title = `ChromeTabs v${window.app.version}`;
  $('open').addEventListener('click', openAll);
  $('add').addEventListener('click', addMore);
  $('url').addEventListener('keydown', (e) => { if (e.key === 'Enter') openAll(); });
  $('count').addEventListener('keydown', (e) => { if (e.key === 'Enter') openAll(); });
  $('reload-all').addEventListener('click', reloadAll);
  $('close-all').addEventListener('click', closeAll);
  $('kofi').addEventListener('click', () => window.app.openKofi());
  $('view-grid').addEventListener('click', () => setView('grid'));
  $('view-tabs').addEventListener('click', () => setView('tabs'));
  $('prev').addEventListener('click', () => setPage(page - 1));
  $('next').addEventListener('click', () => setPage(page + 1));
  new ResizeObserver(() => layout()).observe(stage);

  // Keys pressed in the app chrome. Keys pressed inside a pane arrive via main.
  // PgUp/PgDn only page the grid from the chrome, so pages can still scroll.
  document.addEventListener('keydown', (e) => {
    if (e.repeat && (e.key === 'F3' || e.key === 'F4')) { e.preventDefault(); return; }
    if (view === 'grid' && !e.ctrlKey && !e.altKey && (e.key === 'PageDown' || e.key === 'PageUp')) {
      e.preventDefault();
      setPage(page + (e.key === 'PageDown' ? 1 : -1));
      return;
    }
    if (view === 'tabs' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
        && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey
        && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) {
      e.preventDefault();
      stepTab(e.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    let key = null;
    if (e.ctrlKey && /^[1-9]$/.test(e.key)) key = 'ctrl+' + e.key;
    else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'w') key = 'ctrl+w';
    else if (e.ctrlKey && e.key === 'Tab') key = e.shiftKey ? 'ctrl+shift+tab' : 'ctrl+tab';
    else if (e.key === 'F2') key = 'f2';
    else if (e.key === 'F12') key = 'f12';
    else if (e.key === 'F3') key = 'f3';
    else if (e.key === 'F4') key = 'f4';
    else if (e.key === 'Escape') key = 'escape';
    if (key) { e.preventDefault(); handleHotkey(key); }
  });
  window.app.onHotkey(handleHotkey);
  layout();
})();
