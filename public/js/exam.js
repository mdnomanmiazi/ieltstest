<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Exam Workspace — ieltsai.net</title>
<style>
  :root { --bar-h: 40px; }
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; overflow: hidden; background: #0f172a; font-family: Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }

  /* ---------- 40px top bar (normal mode) ---------- */
  #bar { height: var(--bar-h); display: flex; align-items: center; gap: 10px; padding: 0 10px; background: #fff; border-bottom: 1px solid #e2e8f0; font-size: 13px; color: #0f172a; white-space: nowrap; }
  #bar a { color: inherit; text-decoration: none; }
  #bar .back { color: #475569; }
  #bar .back:hover { color: #0f172a; }
  #title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
  #credit { color: #92400e; background: #fef3c7; border: 1px solid #fde68a; border-radius: 999px; padding: 2px 10px; font-size: 12px; }
  #credit b { text-decoration: underline; }
  #clock { font: 700 15px ui-monospace, SFMono-Regular, Menlo, monospace; min-width: 52px; text-align: center; }
  #clock.low, #pillClock.low { color: #dc2626; }
  .btn { height: 28px; padding: 0 12px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; color: #334155; font: 600 12px inherit; cursor: pointer; display: inline-flex; align-items: center; }
  .btn:hover { border-color: #4f46e5; }
  #fsBtn { background: #16a34a; border-color: #16a34a; color: #fff; font-size: 13px; padding: 0 14px; box-shadow: 0 0 0 0 rgba(22,163,74,.5); animation: glow 2.2s infinite; }
  #fsBtn:hover { background: #15803d; }
  @keyframes glow { 70% { box-shadow: 0 0 0 8px rgba(22,163,74,0); } 100% { box-shadow: 0 0 0 0 rgba(22,163,74,0); } }

  /* ---------- iframe wrapper: never clipped ---------- */
  #frameWrap { position: relative; width: 100%; height: calc(100vh - var(--bar-h)); background: #fff; }
  #frame { display: block; width: 100%; height: 100%; border: 0; }
  #missing { display: none; position: absolute; inset: 0; align-items: center; justify-content: center; background: #f8fafc; color: #475569; text-align: center; }
  @supports (height: 100dvh) { #frameWrap { height: calc(100dvh - var(--bar-h)); } body.focus #frameWrap { height: 100dvh; } }

  /* ---------- Focus Mode ---------- */
  body.focus #bar { display: none; }
  body.focus #frameWrap { width: 100vw; height: 100vh; }
  body.focus #frame { width: 100vw; height: 100vh; }

  /* floating pill (bottom-left, only in Focus Mode) */
  #pill { display: none; position: fixed; left: 10px; bottom: 10px; z-index: 50; align-items: center; gap: 8px; padding: 5px 6px 5px 12px; border-radius: 999px; background: rgba(15,23,42,.92); color: #fff; font-size: 12px; opacity: .22; transition: opacity .2s; }
  #pill:hover, #pill:focus-within { opacity: 1; }
  body.focus #pill { display: flex; }
  #pill a, #pill button { color: #fff; text-decoration: none; background: rgba(255,255,255,.14); border: 0; border-radius: 999px; padding: 4px 10px; font: 600 12px inherit; cursor: pointer; }
  #pill a:hover, #pill button:hover { background: rgba(255,255,255,.28); }
  #pill .sep { opacity: .4; }
  #pillClock { font: 700 12px ui-monospace, Menlo, monospace; }

  @media (max-width: 860px) { #credit, #meta { display: none; } }
  @media (max-width: 560px) { #openBtn { display: none; } #fsBtn span { display: none; } }
</style>
</head>
<body>

<div id="bar">
  <a class="back" href="/#library">← Library</a>
  <div id="title">Loading test…</div>
  <span id="credit">Provided by <a href="https://engnovate.com" target="_blank" rel="noopener"><b>Engnovate</b></a></span>
  <span id="clock" title="Exam timer">--:--</span>
  <button id="timerBtn" class="btn" type="button">Start timer</button>
  <a id="openBtn" class="btn" target="_blank" rel="noopener">Open on Engnovate ↗</a>
  <button id="fsBtn" class="btn" type="button" title="Alt + F, or press F11 once">⛶ <span>Enter Fullscreen Focus</span></button>
</div>

<div id="frameWrap">
  <iframe id="frame" title="IELTS test" allow="autoplay; fullscreen" referrerpolicy="no-referrer-when-downgrade"></iframe>
  <div id="missing"><div><p>That test could not be found.</p><a href="/#library">Back to the library</a></div></div>
</div>

<div id="pill" role="toolbar" aria-label="Focus mode controls">
  <span id="pillClock">--:--</span>
  <span class="sep">|</span>
  <a href="/#library">← Library</a>
  <button id="pillFsBtn" type="button" title="Browser fullscreen (needs a click)">⛶ Fullscreen</button>
  <button id="exitBtn" type="button" aria-pressed="true">Exit Focus</button>
  <span id="pillHint"></span>
</div>

<script>
(async () => {
  const $ = (s) => document.querySelector(s);
  const MINUTES = { Reading: 60, Listening: 40, Writing: 60 };

  /* ---------------- load test ---------------- */
  const id = new URLSearchParams(location.search).get('id');
  let test = null;
  try { test = (await (await fetch('/api/tests')).json()).tests.find((t) => t.id === id) || null; } catch (e) { /* shown as not found */ }
  if (test) {
    document.title = test.title + ' — ieltsai.net';
    $('#title').textContent = test.title;
    $('#openBtn').href = test.url;
    $('#frame').src = test.url;
  } else {
    $('#title').textContent = 'Test not found';
    $('#openBtn').style.display = 'none';
    $('#missing').style.display = 'flex';
  }

  /* ---------------- timer ---------------- */
  const total = (test ? MINUTES[test.skill] : 60) * 60;
  let remaining = total, running = false, tick = null, endAt = 0;
  const fmt = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  function paintTimer() {
    for (const el of [$('#clock'), $('#pillClock')]) {
      el.textContent = fmt(remaining);
      el.classList.toggle('low', running && remaining <= 300 && remaining > 0);
    }
    $('#timerBtn').textContent = running ? 'Pause' : remaining === total ? 'Start timer' : remaining === 0 ? "Time's up" : 'Resume';
  }
  function beep() {
    try {
      const ctx = new AudioContext();
      [0, 0.35, 0.7].forEach((t) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(ctx.destination);
        o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.2);
      });
    } catch (e) { /* audio blocked */ }
  }
  function toggleTimer() {
    if (remaining === 0) return;
    if (running) { running = false; clearInterval(tick); }
    else {
      running = true; endAt = Date.now() + remaining * 1000;
      tick = setInterval(() => {
        remaining = Math.max(0, Math.round((endAt - Date.now()) / 1000));
        if (remaining === 0) { running = false; clearInterval(tick); beep(); hint("Time's up!", 6000); }
        paintTimer();
      }, 250);
    }
    paintTimer();
  }
  $('#timerBtn').addEventListener('click', toggleTimer);
  paintTimer();

  /* ---------------- Focus Mode (auto-entry + native F11/fullscreen detection) ---------------- */
  const FOCUS_PARAM = 'focus', STORE_KEY = 'ieltsAutoFocus';
  let manualFocus = false;   // layout-only focus: auto-entry, or fullscreen unavailable/denied
  let ownFullscreen = false; // we called requestFullscreen()
  const inRealFullscreen = () => !!document.fullscreenElement;
  const isFullscreen = () => inRealFullscreen() || window.innerHeight >= screen.height - 5;
  const isFocus = () => document.body.classList.contains('focus');

  function syncFocus() {
    const on = manualFocus || isFullscreen();
    document.body.classList.toggle('focus', on);
    $('#exitBtn').textContent = 'Exit Focus';
    $('#exitBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('#pillFsBtn').style.display = inRealFullscreen() ? 'none' : '';
    $('#fsBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  window.addEventListener('resize', syncFocus);                 // native F11 / Esc, even after clicking inside the iframe
  document.addEventListener('fullscreenchange', () => {
    if (!inRealFullscreen() && ownFullscreen) { ownFullscreen = false; manualFocus = false; removeFocusParam(); }
    syncFocus();
  });
  document.addEventListener('webkitfullscreenchange', syncFocus);

  let hintTimer;
  function hint(text, ms = 3500) {
    $('#pillHint').textContent = text;
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => { $('#pillHint').textContent = ''; }, ms);
  }
  function removeFocusParam() {
    try {
      const u = new URL(location.href);
      if (!u.searchParams.has(FOCUS_PARAM)) return;
      u.searchParams.delete(FOCUS_PARAM);
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch (e) { /* ignore */ }
  }

  /** userGesture=true only from a real click/keypress: browsers reject requestFullscreen() otherwise. */
  async function enterFocus(userGesture) {
    manualFocus = true;                       // layout switches immediately, fullscreen is a bonus
    syncFocus();
    if (!userGesture) return;
    try { await document.documentElement.requestFullscreen(); ownFullscreen = true; }
    catch (e) { /* denied/unsupported: layout-only focus stays */ }
    syncFocus();
  }
  async function exitFocus() {
    manualFocus = false; ownFullscreen = false;
    if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch (e) { /* ignore */ } }
    removeFocusParam();
    syncFocus();
    if (isFullscreen()) hint('Browser fullscreen is on — press F11 to leave it.', 5000);   // native F11 can't be exited from JS
  }
  const toggleFocus = () => (isFocus() ? exitFocus() : enterFocus(true));

  $('#fsBtn').addEventListener('click', () => enterFocus(true));
  $('#pillFsBtn').addEventListener('click', () => enterFocus(true));
  $('#exitBtn').addEventListener('click', exitFocus);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && manualFocus && !inRealFullscreen()) exitFocus();   // fullscreen Esc is handled by the browser
  });

  // Auto-entry: ?focus=1 or the sessionStorage flag set by a library click (flag is read once, then cleared)
  let autoFocus = false;
  try { autoFocus = new URLSearchParams(location.search).get(FOCUS_PARAM) === '1'; } catch (e) { /* ignore */ }
  try { autoFocus = (sessionStorage.getItem(STORE_KEY) === 'true') || autoFocus; sessionStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ }
  if (autoFocus && test) enterFocus(false);   // no user gesture on load: layout only, no fullscreen call

  /* ---------------- shortcuts (work while the outer page has focus) ---------------- */
  let f11 = [];
  window.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'f') { e.preventDefault(); toggleFocus(); return; }
    if (e.key === 'F11' && !e.repeat) {
      // Not prevented: the browser's own fullscreen is detected by syncFocus().
      const now = Date.now();
      f11 = f11.filter((t) => now - t <= 1500).concat(now);
      if (f11.length >= 3) {
        f11 = [];
        setTimeout(() => { syncFocus(); if (!isFocus()) enterFocus(false); }, 300);
      }
    }
  });

  syncFocus();   // already fullscreen when the page loads
})();
</script>
</body>
</html>
