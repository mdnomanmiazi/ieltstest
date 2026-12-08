import { $, esc, toast, currentUser, refreshSession } from './common.js';
import { requireLogin, requireExtension } from './gates.js';
import { loadProgress, isComplete, hasNote, notePreview, completedIds, toggleComplete, openNotesModal, onProgress } from './progress.js';

const PAGE = 36;
const SKILL_STYLE = {
  Reading: 'bg-sky-50 text-sky-700 border-sky-200',
  Listening: 'bg-amber-50 text-amber-700 border-amber-200',
  Writing: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};
const SKILL_ICON = { Reading: '📖', Listening: '🎧', Writing: '✍️' };

export async function initLibrary() {
  let data;
  try { data = await (await fetch('/api/tests')).json(); }
  catch { toast('Could not load the test catalog.', 'error'); return; }
  const tests = data.tests.map((t) => ({
    ...t,
    hay: `${t.title} ${t.series} ${t.skill} ${t.module} book ${t.book ?? ''} test ${t.testNo} ${t.task ? 'task ' + t.task : ''}`.toLowerCase(),
  }));
  const byId = new Map(tests.map((t) => [t.id, t]));
  $('#heroCount').textContent = data.meta.total.toLocaleString();

  const f = { q: '', skill: 'All', module: 'All', series: 'All', status: 'All', shown: PAGE };
  const skills = ['All', 'Reading', 'Listening', 'Writing'];
  const modules = ['All', 'Academic', 'General Training'];

  // ---------------------------------------------------------------- progress + access
  const ensureProgress = async () => { try { await loadProgress(); } catch { /* shown by api errors elsewhere */ } };
  if (currentUser) await ensureProgress();
  onProgress(() => draw());

  /** Login first, then extension, then open the exam workspace. Nothing launches without both. */
  async function launchTest(id) {
    const loggedIn = await requireLogin({ title: 'Log in to take this test', text: 'Free practice tests need a free account so we can save your progress and notes.' });
    if (!loggedIn) return;
    await ensureProgress();
    const ok = await requireExtension({ beforeReload: () => { try { sessionStorage.setItem('ia_resume', id); } catch { /* ignore */ } } });
    if (!ok) return;
    try { sessionStorage.setItem('ieltsAutoFocus', 'true'); } catch { /* ignore */ }
    location.href = `/exam?id=${encodeURIComponent(id)}&focus=1`;
  }

  async function withLogin(text, fn) {
    if (!(await requireLogin({ title: 'Log in to continue', text }))) return;
    await ensureProgress();
    fn();
  }

  // ---------------------------------------------------------------- filters UI
  const count = (pred) => tests.filter(pred).length;
  const pills = (host, items, key, counter) => {
    $(host).innerHTML = items.map((v) =>
      `<button class="pill ${f[key] === v ? 'on' : ''}" data-v="${esc(v)}">${v}${counter ? ` <span class="ml-1 opacity-70">${counter(v)}</span>` : ''}</button>`).join('');
    $(host).querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { f[key] = b.dataset.v; f.shown = PAGE; draw(); }));
  };

  const seriesNames = [...new Set(tests.map((t) => t.series))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  $('#series').innerHTML = `<option value="All">All books &amp; series (${seriesNames.length})</option>` +
    seriesNames.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
  $('#series').addEventListener('change', (e) => { f.series = e.target.value; f.shown = PAGE; draw(); });

  let timer;
  $('#q').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { f.q = e.target.value.trim().toLowerCase(); f.shown = PAGE; draw(); }, 120); });
  $('#reset').addEventListener('click', () => { Object.assign(f, { q: '', skill: 'All', module: 'All', series: 'All', status: 'All', shown: PAGE }); $('#q').value = ''; $('#series').value = 'All'; draw(); });
  $('#more').addEventListener('click', () => { f.shown += PAGE; draw(); });

  // ---------------------------------------------------------------- card actions (delegated)
  $('#grid').addEventListener('click', (e) => {
    const open = e.target.closest('a[data-open]');
    if (open) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;   // new-tab clicks still hit the gate on /exam
      e.preventDefault();
      launchTest(open.dataset.open);
      return;
    }
    const notes = e.target.closest('[data-notes]');
    if (notes) return withLogin('Log in to write and save notes for each test.', () => openNotesModal(byId.get(notes.dataset.notes)));
    const done = e.target.closest('[data-done]');
    if (done) return withLogin('Log in to track which tests you have completed.', () => toggleComplete(done.dataset.done));
  });

  function drawStatusPills() {
    const n = [...completedIds()].filter((id) => byId.has(id)).length;
    $('#statusPills').innerHTML =
      `<button class="pill ${f.status === 'All' ? 'on' : ''}" data-s="All">All tests</button>` +
      `<button class="pill ${f.status === 'Completed' ? 'on' : ''}" data-s="Completed">✓ Completed (${n})</button>`;
    $('#statusPills').querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
      if (b.dataset.s === 'Completed' && !currentUser) {
        if (!(await requireLogin({ title: 'Log in to see completed tests', text: 'Your completed tests are saved to your account.' }))) return;
        await ensureProgress();
      }
      f.status = b.dataset.s; f.shown = PAGE; draw();
    }));
  }

  function card(t) {
    const done = isComplete(t.id), noted = hasNote(t.id);
    return `
      <div class="bg-white border ${done ? 'border-emerald-300' : 'border-slate-200'} rounded-xl p-4 hover:shadow-md transition flex flex-col gap-2">
        <a href="/exam?id=${encodeURIComponent(t.id)}&focus=1" data-open="${esc(t.id)}" class="group flex flex-col gap-2 flex-1">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold border rounded-full px-2 py-0.5 ${SKILL_STYLE[t.skill]}">${SKILL_ICON[t.skill]} ${t.skill}</span>
            <span class="text-xs text-slate-500">${esc(t.module)}</span>
          </div>
          <div class="font-semibold leading-snug group-hover:text-brand-700">${esc(t.title)}</div>
          ${done ? '<div class="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2 py-1">✓ Completed — You took this test</div>' : ''}
          <div class="text-xs text-slate-500 mt-auto">${esc(t.series)} · Start test →</div>
        </a>
        ${noted ? `<div class="text-xs italic text-amber-900 bg-amber-50 border border-amber-100 rounded-md px-2 py-1 break-words" title="Your note">📝 ${esc(notePreview(t.id))}</div>` : ''}
        <div class="flex gap-2 pt-2 border-t border-slate-100">
          <button type="button" data-notes="${esc(t.id)}" class="text-xs font-semibold rounded-lg border ${noted ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-slate-300 text-slate-600'} hover:border-brand-600 px-3 py-1.5 inline-flex items-center gap-1">📝 Notes${noted ? ' <span class="inline-block w-1.5 h-1.5 rounded-full bg-amber-500"></span>' : ''}</button>
          <button type="button" data-done="${esc(t.id)}" aria-pressed="${done}" title="${done ? 'Click to mark as not completed' : 'Mark this test as completed'}" class="text-xs font-semibold rounded-lg border px-3 py-1.5 ${done ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700' : 'border-slate-300 text-slate-600 hover:border-emerald-500'}">${done ? '✓ Completed' : 'Mark complete'}</button>
        </div>
      </div>`;
  }

  function draw() {
    pills('#skillPills', skills, 'skill', (v) => count((t) => v === 'All' || t.skill === v));
    pills('#modulePills', modules, 'module', (v) => count((t) => v === 'All' || t.module === v));
    drawStatusPills();
    const words = f.q.split(/\s+/).filter(Boolean);
    const list = tests.filter((t) =>
      (f.status === 'All' || isComplete(t.id)) &&
      (f.skill === 'All' || t.skill === f.skill) && (f.module === 'All' || t.module === f.module) &&
      (f.series === 'All' || t.series === f.series) && words.every((w) => t.hay.includes(w)));
    $('#resultCount').textContent = `${list.length.toLocaleString()} test${list.length === 1 ? '' : 's'}`;
    $('#grid').innerHTML = list.slice(0, f.shown).map(card).join('');
    const empty = $('#empty');
    if (!list.length) {
      empty.classList.remove('hidden');
      empty.textContent = f.status === 'Completed' && !words.length && f.skill === 'All' && f.module === 'All' && f.series === 'All'
        ? "You haven't marked any tests as completed yet. Tap “Mark complete” on a test card after you finish it."
        : f.module === 'General Training' && !words.length && f.skill === 'All' && f.series === 'All'
          ? 'General Training tests are not in the library yet — all current tests are Academic.'
          : 'No tests match your search. Try fewer words or reset the filters.';
    } else empty.classList.add('hidden');
    $('#more').classList.toggle('hidden', list.length <= f.shown);
    $('#more').textContent = `Show more (${list.length - f.shown} remaining)`;
  }
  draw();

  // Back from "reload page" in the extension gate: carry on with the test the student picked.
  let resume = null;
  try { resume = sessionStorage.getItem('ia_resume'); sessionStorage.removeItem('ia_resume'); } catch { /* ignore */ }
  if (resume && byId.has(resume)) launchTest(resume);
}
