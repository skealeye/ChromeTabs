// Runs inside every pane. Detects a *visible* captcha challenge and tells the
// app so a human can solve it. It never interacts with the captcha (it only resizes
// the box reCAPTCHA puts a small-viewport challenge in; see refitChallenge).
const { ipcRenderer } = require('electron');

const MIN_SIZE = 50;
let last = null;

function isChallengeFrame(src) {
  if (/recaptcha/i.test(src) && /bframe/i.test(src)) return true; // reCAPTCHA v2 / enterprise challenge
  if (/hcaptcha/i.test(src) && /frame=challenge/i.test(src)) return true; // hCaptcha challenge
  return false;
}

function isShown(frame) {
  const r = frame.getBoundingClientRect();
  if (r.width <= MIN_SIZE || r.height <= MIN_SIZE) return false;
  if (r.bottom < -1000 || r.right < -1000) return false; // parked off-screen while idle
  for (let e = frame; e && e.nodeType === 1; e = e.parentElement) {
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
  }
  return true;
}

function check() {
  refitChallenge();
  let visible = false;
  for (const f of document.querySelectorAll('iframe')) {
    if (isChallengeFrame(f.src || '') && isShown(f)) { visible = true; break; }
  }
  if (visible !== last) {
    last = visible;
    ipcRenderer.sendToHost('captcha', visible);
  }
}

let pending = false;
function schedule() {
  if (pending) return;
  pending = true;
  setTimeout(() => { pending = false; check(); }, 200);
}

// Tell the app when the person clicks inside this session (acknowledges its flags).
window.addEventListener('mousedown', (e) => { if (e.isTrusted) ipcRenderer.sendToHost('touch'); }, true);

// Left/Right arrows: offer them to the app (Tabs view uses them to switch sessions),
// unless you're typing in a field or the page itself already used the key.
function isEditable(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}
window.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  if (isEditable(document.activeElement)) return;
  ipcRenderer.sendToHost('arrow', e.key === 'ArrowRight' ? 1 : -1);
});

// reCAPTCHA opened in a small viewport (a grid tile) puts its challenge in a
// position:fixed scroll box sized to that viewport, and never resizes it, so once
// maximized the challenge is stuck in a tiny scroll box. Keep that box sized to the
// challenge iframe, capped to the viewport, as reCAPTCHA does when it opens.
// In that layout reCAPTCHA also makes the iframe shorter than its content, cutting off
// Verify/Skip, so grow the iframe to its content height (read by main). Layout only.
const setStyle = (style, k, v) => { if (style[k] !== v) style[k] = v; }; // no-op writes would retrigger the observer
const ours = new WeakMap(); // iframe -> { base: reCAPTCHA's own height, set: the height we wrote }
let measuring = false;

async function growToContent(f) {
  let st = ours.get(f);
  // A height we didn't write is reCAPTCHA's own (a new round): start from it again.
  if (!st || f.style.height !== st.set) { st = { base: f.style.height, set: f.style.height }; ours.set(f, st); }
  if (measuring) return;
  measuring = true;
  try {
    const content = await ipcRenderer.invoke('challenge-height', f.src);
    if (!content || ours.get(f) !== st || f.style.height !== st.set) return; // changed meanwhile; next check redoes it
    const want = `${Math.max(parseFloat(st.base) || 0, Math.ceil(content))}px`;
    if (want !== f.style.height) { st.set = want; f.style.height = want; }
  } catch { /* main not answering: leave reCAPTCHA's size */ } finally { measuring = false; }
}

function refitChallenge() {
  for (const f of document.querySelectorAll('iframe')) {
    if (!/recaptcha/i.test(f.src || '') || !/bframe/i.test(f.src || '')) continue;
    const box = f.parentElement;
    if (!box || getComputedStyle(box).position !== 'fixed') continue; // the normal popup needs nothing
    if (getComputedStyle(box).visibility !== 'hidden') growToContent(f);
    setStyle(f.style, 'verticalAlign', 'top'); // no baseline gap under the iframe, so no scrollbars when it fits
    setStyle(box.style, 'width', `${Math.min(f.offsetWidth, window.innerWidth)}px`);
    setStyle(box.style, 'height', `${Math.min(f.offsetHeight, window.innerHeight)}px`);
  }
}
window.addEventListener('resize', refitChallenge);

window.addEventListener('DOMContentLoaded', () => {
  check();
  new MutationObserver(schedule).observe(document.documentElement, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class', 'src', 'hidden'],
  });
  setInterval(check, 1000);
});
