import { initPage, $, toast } from './common.js';

const MINUTES = { Reading: 60, Listening: 40, Writing: 60 };
await initPage('library');

// ---------------------------------------------------------------- load test
const id = new URLSearchParams(location.search).get('id');
let test = null;
try {
  const data = await (await fetch('/api/tests')).json();
  test = data.tests.find((t) => t.id === id);
} catch { /* handled below */ }

if (!test) {
  $('#missing').classList.remove('hidden');
  $('#title').textContent = 'Test not found';
} else {
  document.title = `${test.title} — ieltsai.net`;
  $('#title').textContent = test.title;
  $('#meta').textContent = `${test.module} · ${test.skill} · ${MINUTES[test.skill]} min · ${test.series}`;
  $('#openBtn').href = test.url;
  $('#frame').src = test.url;
}

// ---------------------------------------------------------------- timer
const total = (test ? MINUTES[test.skill] : 60) * 60;
let remaining = total, running = false, tick = null, endAt = 0;
const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

function paint() {
  for (const el of [$('#clock'), $('#miniClock')]) {
    el.textContent = fmt(remaining);
    el.classList.toggle('timer-low', remaining <= 300 && remaining > 0 && running);
  }
  $('#startBtn').textContent = running ? 'Pause' : remaining === total ? 'Start timer' : remaining === 0 ? 'Time is up' : 'Resume';
  $('#startBtn').className = `text-white text-sm font-semibold rounded-lg px-4 py-2 ${running ? 'bg-amber-500 hover:bg-amber-600' : 'bg-emerald-600 hover:bg-emerald-700'}`;
  $('#miniToggle').textContent = running ? 'Pause' : 'Start';
}

function beep() {
  try {
    const ctx = new AudioContext();
    [0, 0.35, 0.7].forEach((t) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(ctx.destination);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.2);
    });
  } catch { /* audio blocked */ }
}

function toggleTimer() {
  if (remaining === 0) return;
  if (running) { running = false; clearInterval(tick); }
  else {
    running = true; endAt = Date.now() + remaining * 1000;
    tick = setInterval(() => {
      remaining = Math.max(0, Math.round((endAt - Date.now()) / 1000));
      if (remaining === 0) {
        running = false; clearInterval(tick); beep();
        toast("Time's up! Stop writing and review your answers.", 'error');
      }
      paint();
    }, 250);
  }
  paint();
}
function resetTimer() { running = false; clearInterval(tick); remaining = total; paint(); }

$('#startBtn').addEventListener('click', toggleTimer);
$('#miniToggle').addEventListener('click', toggleTimer);
$('#resetBtn').addEventListener('click', resetTimer);
paint();

// ---------------------------------------------------------------- focus mode
const isFocus = () => document.body.classList.contains('focus');
async function setFocus(on) {
  document.body.classList.toggle('focus', on);
  try {
    if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen();
    if (!on && document.fullscreenElement) await document.exitFullscreen();
  } catch { /* fullscreen unsupported (e.g. iOS): the layout still switches to focus mode */ }
}
$('#focusBtn').addEventListener('click', () => setFocus(!isFocus()));
$('#miniExit').addEventListener('click', () => setFocus(false));
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && isFocus()) document.body.classList.remove('focus'); });

// Triple F11 within 1.5 seconds toggles Focus Mode.
let f11 = [];
window.addEventListener('keydown', (e) => {
  if (e.key !== 'F11') return;
  e.preventDefault();
  if (e.repeat) return;
  const now = Date.now();
  f11 = [...f11.filter((t) => now - t <= 1500), now];
  if (f11.length >= 3) { f11 = []; setFocus(!isFocus()); }
}, { capture: true });
