import { initPage, api, $, esc, store, toast, openAuth, startCheckout } from './common.js';

const SILENCE_MS = 2000;          // auto-send after 2.0 s of silence
const PART2_SILENCE_MS = 3500;    // candidates pause more while giving the long turn
const PREP_SECONDS = 60;
const PART2_MAX_MS = 120000;
const DEMO_MAX_MS = 60000;
const TURN_MAX_MS = 90000;
const IDLE_RESTART_MS = 20000;    // restart an empty recording so clips never grow huge
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';

const user = await initPage('speaking');
const player = $('#player');

const S = {
  runId: 0, running: false, history: [], part: 1, demo: false, stream: null, ctx: null, analyser: null,
  noise: 0.008, stopListening: null, heartbeat: null, prepTimer: null, rec: null,
};

// ---------------------------------------------------------------- idle screen
$('#voice').value = store.get('ia_voice') || 'bf_emma';
$('#voice').addEventListener('change', (e) => store.set('ia_voice', e.target.value));
const voice = () => $('#voice').value;

function planBanner() {
  const b = $('#planBanner');
  if (!user) {
    b.className = 'rounded-lg px-4 py-3 text-sm mb-4 bg-slate-100 text-slate-700';
    b.innerHTML = 'Log in to start. New accounts get <b>one free 60-second demo answer</b>.';
  } else if (user.subscription.active) {
    b.className = 'rounded-lg px-4 py-3 text-sm mb-4 bg-emerald-50 text-emerald-800 border border-emerald-200';
    b.innerHTML = `✅ <b>Active — ${user.subscription.daysRemaining} day${user.subscription.daysRemaining === 1 ? '' : 's'} remaining.</b> Unlimited speaking tests.`;
  } else if (!user.demoUsed) {
    b.className = 'rounded-lg px-4 py-3 text-sm mb-4 bg-amber-50 text-amber-900 border border-amber-200';
    b.innerHTML = '🎁 You can take <b>1 free 60-second demo turn</b>. Subscribe (৳499 / 30 days) for the full test and Band scorecard.';
  } else {
    b.className = 'rounded-lg px-4 py-3 text-sm mb-4 bg-amber-50 text-amber-900 border border-amber-200';
    b.innerHTML = 'Your free demo has been used. Subscribe for ৳499 / 30 days to take unlimited full tests.';
    $('#startBtn').classList.add('opacity-50');
  }
  $('#upgradeBtn').classList.toggle('hidden', !!user?.subscription.active);
}
planBanner();

$('#startBtn').addEventListener('click', startTest);
$('#upgradeBtn').addEventListener('click', (e) => startCheckout(e.currentTarget));
$('#upBuy').addEventListener('click', (e) => startCheckout(e.currentTarget));
$('#upClose').addEventListener('click', () => $('#upgrade').classList.add('hidden'));

function showUpgrade(title, text) {
  if (title) $('#upTitle').textContent = title;
  if (text) $('#upText').textContent = text;
  $('#upgrade').classList.remove('hidden');
}
function showLock(msg) {
  const el = $('#lockMsg'); el.textContent = msg; el.classList.remove('hidden');
}

// ---------------------------------------------------------------- start / stop
async function startTest() {
  if (!user) return openAuth('login');
  $('#lockMsg').classList.add('hidden');
  const btn = $('#startBtn'); btn.disabled = true;
  let info;
  try {
    info = await api('/api/speaking/start', { method: 'POST' });
  } catch (e) {
    btn.disabled = false;
    if (e.code === 'SESSION_IN_USE') return showLock(e.message);
    if (e.code === 'SUBSCRIPTION_REQUIRED') return showUpgrade('Your free demo is finished', 'Subscribe to continue with full tests and a Band scorecard.');
    if (e.status === 401) return openAuth('login');
    return toast(e.message, 'error');
  }
  // Unlock audio playback inside this click, so later async playback is allowed (Safari/iOS).
  player.src = SILENT_WAV; player.play().catch(() => {});
  try {
    S.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    btn.disabled = false;
    api('/api/speaking/end', { method: 'POST' }).catch(() => {});
    return toast('Microphone access is required. Please allow it in your browser and try again.', 'error');
  }
  S.ctx = new (window.AudioContext || window.webkitAudioContext)();
  await S.ctx.resume().catch(() => {});
  S.analyser = S.ctx.createAnalyser(); S.analyser.fftSize = 1024;
  S.ctx.createMediaStreamSource(S.stream).connect(S.analyser);

  S.runId++; S.running = true; S.history = []; S.part = 1; S.demo = info.demo; S.noise = 0.008;
  $('#log').innerHTML = ''; $('#cue').classList.add('hidden');
  $('#idle').classList.add('hidden'); $('#live').classList.remove('hidden');
  btn.disabled = false;
  setPart(1);
  S.heartbeat = setInterval(async () => {
    try { await api('/api/speaking/heartbeat', { method: 'POST' }); }
    catch (e) { if (e.code === 'SESSION_IN_USE') { teardown(false); showLock(e.message); } }
  }, 45000);
  sendTurn(null);
}

function teardown(release = true) {
  S.runId++; S.running = false;
  clearInterval(S.heartbeat); clearInterval(S.prepTimer);
  try { S.rec?.state !== 'inactive' && S.rec?.stop(); } catch { /* already stopped */ }
  S.stopListening = null;
  S.stream?.getTracks().forEach((t) => t.stop()); S.stream = null;
  S.ctx?.close().catch(() => {}); S.ctx = null;
  player.pause(); window.speechSynthesis?.cancel();
  if (release) api('/api/speaking/end', { method: 'POST' }).catch(() => {});
  $('#live').classList.add('hidden'); $('#idle').classList.remove('hidden');
  $('#meter').style.width = '0';
}

window.addEventListener('pagehide', () => { if (S.running) navigator.sendBeacon('/api/speaking/end'); });
$('#quitBtn').addEventListener('click', () => { if (confirm('Quit this test without a score?')) teardown(true); });
$('#finishBtn').addEventListener('click', finishTest);
$('#sendBtn').addEventListener('click', () => S.stopListening?.());

// ---------------------------------------------------------------- UI helpers
function setStatus(kind, sub = '') {
  const map = {
    speaking: ['Examiner is speaking…', '🗣️', 'bg-brand-600 text-white pulse'],
    listening: ['Your turn — speak now', '🎙️', 'bg-emerald-500 text-white pulse'],
    thinking: ['Examiner is thinking…', '⏳', 'bg-amber-400 text-white'],
    prep: ['Preparation time', '📝', 'bg-amber-400 text-white'],
    idle: ['Ready', '🎙️', 'bg-slate-200'],
  };
  const [text, icon, cls] = map[kind] || map.idle;
  $('#status').textContent = text; $('#substatus').textContent = sub;
  $('#orb').className = `mx-auto w-24 h-24 rounded-full flex items-center justify-center text-4xl transition ${cls}`;
  $('#orb').textContent = icon;
  $('#sendBtn').classList.toggle('hidden', kind !== 'listening');
}
function setPart(p) {
  S.part = p;
  document.querySelectorAll('#parts [data-p]').forEach((el) => el.classList.toggle('on', Number(el.dataset.p) === p));
}
function addBubble(role, text) {
  const d = document.createElement('div');
  d.className = `rounded-xl px-4 py-2.5 text-sm ${role === 'examiner' ? 'bubble-ex' : 'bubble-st ml-6'}`;
  d.innerHTML = `<div class="text-[11px] font-semibold uppercase tracking-wide ${role === 'examiner' ? 'text-brand-700' : 'text-slate-500'} mb-0.5">${role === 'examiner' ? 'Examiner' : 'You'}</div>${esc(text)}`;
  $('#log').append(d); $('#log').scrollTop = $('#log').scrollHeight;
}
const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

// ---------------------------------------------------------------- turn loop
async function sendTurn(blob) {
  const run = S.runId;
  setStatus('thinking', blob ? 'Transcribing your answer…' : 'Preparing your test…');
  const fd = new FormData();
  fd.append('history', JSON.stringify(S.history));
  fd.append('voice', voice());
  if (blob) fd.append('audio', blob, `speech.${/mp4|aac/.test(blob.type) ? 'mp4' : 'webm'}`);
  else fd.append('start', '1');

  let data;
  try {
    data = await api('/api/speaking-turn', { method: 'POST', form: fd });
  } catch (e) {
    if (run !== S.runId) return;
    if (e.code === 'SESSION_IN_USE') { teardown(false); return showLock(e.message); }
    if (e.code === 'SUBSCRIPTION_REQUIRED') { teardown(true); return showUpgrade('Your free demo is finished', e.message); }
    if (e.status === 401) { teardown(false); return openAuth('login'); }
    toast(e.message, 'error');
    return blob ? listen() : (teardown(true), undefined); // answer again, or abort if the opening failed
  }
  if (run !== S.runId) return;
  if (data.ignored) { toast("I didn't catch that — please speak a little louder.", 'info'); return listen(); }

  S.history = data.history; setPart(data.part);
  if (data.studentText) addBubble('student', data.studentText);
  addBubble('examiner', data.examinerText);

  setStatus('speaking');
  await playExaminer(data.audioBase64, data.examinerText);
  if (run !== S.runId) return;

  if (data.finished) return finishTest();
  if (data.demoEnded) {
    teardown(true);
    return showUpgrade('Demo complete — nice start!', 'Subscribe for the full Part 1–2–3 test with a Band 0–9 scorecard and personal tips.');
  }
  if (data.cueCard) return runPrep(data.cueCard);
  listen();
}

function playExaminer(b64, text) {
  return new Promise((resolve) => {
    const speakFallback = () => {
      if (!('speechSynthesis' in window)) return setTimeout(resolve, Math.min(8000, text.length * 60));
      const u = new SpeechSynthesisUtterance(text); u.lang = 'en-GB'; u.rate = 0.95;
      const want = voice() === 'bm_george' ? /male|george|daniel/i : /female|emma|kate|serena|hazel/i;
      const v = speechSynthesis.getVoices().filter((x) => /en-GB/i.test(x.lang));
      u.voice = v.find((x) => want.test(x.name)) || v[0] || null;
      u.onend = resolve; u.onerror = resolve; speechSynthesis.speak(u);
    };
    if (!b64) return speakFallback();
    player.onended = () => resolve(); player.onerror = speakFallback;
    player.src = `data:audio/mpeg;base64,${b64}`;
    player.play().catch(speakFallback);
  });
}

// ---------------------------------------------------------------- Part 2 cue card
function runPrep(card) {
  const run = S.runId;
  $('#cueTopic').textContent = card.topic;
  $('#cuePoints').innerHTML = card.points.map((p) => `<li>${esc(p)}</li>`).join('');
  $('#cue').classList.remove('hidden');
  $('#cueNote').textContent = 'You have 1 minute to prepare. You may make notes on paper.';
  $('#skipPrep').classList.remove('hidden');
  setStatus('prep', 'Make notes — speaking starts automatically');
  let left = PREP_SECONDS;
  $('#cueTimer').textContent = mmss(left);
  const go = () => {
    clearInterval(S.prepTimer);
    if (run !== S.runId) return;
    $('#skipPrep').classList.add('hidden');
    $('#cueNote').textContent = 'Speak for 1–2 minutes. I will stop you when time is up.';
    listen({ part2: true });
  };
  $('#skipPrep').onclick = go;
  S.prepTimer = setInterval(() => {
    left -= 1; $('#cueTimer').textContent = mmss(Math.max(0, left));
    if (left <= 0) go();
  }, 1000);
}

// ---------------------------------------------------------------- hands-free listening (VAD)
function listen({ part2 = false } = {}) {
  const run = S.runId;
  if (!S.running || !S.stream) return;
  const demo = S.demo && !part2;
  const maxMs = part2 ? PART2_MAX_MS : demo ? DEMO_MAX_MS : TURN_MAX_MS;
  const silenceMs = part2 ? PART2_SILENCE_MS : SILENCE_MS;
  if (!part2) $('#cue').classList.add('hidden');
  setStatus('listening', part2 ? 'Talk for up to 2 minutes' : demo ? 'Free demo: up to 60 seconds' : 'I will reply when you pause for 2 seconds');

  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
  const rec = new MediaRecorder(S.stream, mime ? { mimeType: mime } : undefined);
  S.rec = rec;
  const chunks = [];
  let heard = false, voiceMs = 0, lastVoice = 0, discard = false;
  const t0 = performance.now(); let prev = t0;
  const buf = new Float32Array(S.analyser.fftSize);

  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    clearInterval(iv);
    if (run !== S.runId) return;
    if (discard) return listen({ part2 });
    sendTurn(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
  };
  const stop = () => { if (rec.state !== 'inactive') rec.stop(); };
  S.stopListening = stop;

  const iv = setInterval(() => {
    if (run !== S.runId) { clearInterval(iv); return; }
    S.analyser.getFloatTimeDomainData(buf);
    let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    $('#meter').style.width = `${Math.min(100, rms * 600)}%`;
    const now = performance.now(), dt = now - prev; prev = now;
    const thr = Math.min(0.08, Math.max(0.02, S.noise * 3 + 0.01));
    if (rms > thr) {
      voiceMs += dt;
      if (voiceMs >= 150) heard = true;
      if (heard) lastVoice = now;
    } else {
      voiceMs = 0;
      S.noise = S.noise * 0.97 + rms * 0.03; // adapt to room noise
    }
    if (heard && now - lastVoice >= silenceMs) return stop();      // 2.0 s of silence → send
    if (now - t0 >= maxMs) return stop();                          // hard cap
    if (!heard && now - t0 >= IDLE_RESTART_MS) { discard = true; stop(); } // nothing said: reset the clip
  }, 50);

  rec.start(250);
}

// ---------------------------------------------------------------- finish + scorecard
async function finishTest() {
  const answers = S.history.filter((m) => m.role === 'student').length;
  if (answers < 3) return toast('Please answer at least 3 questions before finishing.', 'info');
  const history = S.history.slice();
  teardown(false);
  const modal = $('#score'), body = $('#scoreBody');
  modal.classList.remove('hidden');
  body.innerHTML = '<div class="text-center py-10"><div class="text-4xl mb-3">📊</div><div class="font-semibold">Marking your test…</div><div class="text-sm text-slate-500">This takes a few seconds.</div></div>';
  try {
    const r = await api('/api/speaking-score', { method: 'POST', json: { history } });
    renderScore(r);
  } catch (e) {
    if (e.code === 'SUBSCRIPTION_REQUIRED') {
      modal.classList.add('hidden'); api('/api/speaking/end', { method: 'POST' }).catch(() => {});
      return showUpgrade('Scorecards are part of the plan', 'Subscribe to get your Band 0–9 scorecard and personal tips.');
    }
    api('/api/speaking/end', { method: 'POST' }).catch(() => {});
    body.innerHTML = `<div class="text-center py-6"><div class="font-semibold mb-2">Couldn't generate the scorecard</div><p class="text-sm text-slate-600 mb-4">${esc(e.message)}</p><button id="scClose" class="pill">Close</button></div>`;
    $('#scClose').onclick = () => modal.classList.add('hidden');
  }
}

function renderScore(r) {
  const bar = (label, v) => `<div><div class="flex justify-between text-sm mb-1"><span>${label}</span><b>${v.toFixed(1)}</b></div>
    <div class="h-2 bg-slate-100 rounded-full"><div class="h-2 bg-brand-600 rounded-full" style="width:${(v / 9) * 100}%"></div></div></div>`;
  $('#scoreBody').innerHTML = `
    <div class="text-center">
      <div class="text-xs font-semibold text-slate-500 uppercase tracking-wide">Estimated overall band</div>
      <div class="text-6xl font-extrabold text-brand-700 my-1">${r.overallBand.toFixed(1)}</div>
      <div class="text-xs text-slate-500">Practice estimate — not an official IELTS result</div>
    </div>
    <div class="space-y-3 mt-5">${bar('Fluency &amp; Coherence', r.fluencyCoherence)}${bar('Lexical Resource', r.lexicalResource)}${bar('Grammatical Range &amp; Accuracy', r.grammaticalRange)}</div>
    <div class="mt-5"><div class="font-semibold text-sm mb-1">Pronunciation notes</div><p class="text-sm text-slate-600">${esc(r.pronunciationNotes)}</p></div>
    <div class="mt-4"><div class="font-semibold text-sm mb-1">How to improve</div>
      <ul class="list-disc list-inside text-sm text-slate-700 space-y-1">${r.actionableTips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>
    <div class="mt-6 flex gap-2 justify-end">
      <a href="/dashboard" class="pill">View dashboard</a>
      <button id="scAgain" class="bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold rounded-lg px-4 py-2">Take another test</button>
    </div>`;
  $('#scAgain').onclick = () => { $('#score').classList.add('hidden'); };
}
