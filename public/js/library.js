import { $, esc, toast } from './common.js';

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
  $('#heroCount').textContent = data.meta.total.toLocaleString();

  const f = { q: '', skill: 'All', module: 'All', series: 'All', shown: PAGE };
  const skills = ['All', 'Reading', 'Listening', 'Writing'];
  const modules = ['All', 'Academic', 'General Training'];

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
  $('#reset').addEventListener('click', () => { Object.assign(f, { q: '', skill: 'All', module: 'All', series: 'All', shown: PAGE }); $('#q').value = ''; $('#series').value = 'All'; draw(); });
  $('#more').addEventListener('click', () => { f.shown += PAGE; draw(); });

  function draw() {
    pills('#skillPills', skills, 'skill', (v) => count((t) => v === 'All' || t.skill === v));
    pills('#modulePills', modules, 'module', (v) => count((t) => v === 'All' || t.module === v));
    const words = f.q.split(/\s+/).filter(Boolean);
    const list = tests.filter((t) =>
      (f.skill === 'All' || t.skill === f.skill) && (f.module === 'All' || t.module === f.module) &&
      (f.series === 'All' || t.series === f.series) && words.every((w) => t.hay.includes(w)));
    $('#resultCount').textContent = `${list.length.toLocaleString()} test${list.length === 1 ? '' : 's'}`;
    $('#grid').innerHTML = list.slice(0, f.shown).map((t) => `
      <a href="/exam?id=${encodeURIComponent(t.id)}&focus=1" class="group bg-white border border-slate-200 rounded-xl p-4 hover:border-brand-600 hover:shadow-md transition flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold border rounded-full px-2 py-0.5 ${SKILL_STYLE[t.skill]}">${SKILL_ICON[t.skill]} ${t.skill}</span>
          <span class="text-xs text-slate-500">${esc(t.module)}</span>
        </div>
        <div class="font-semibold leading-snug group-hover:text-brand-700">${esc(t.title)}</div>
        <div class="text-xs text-slate-500 mt-auto">${esc(t.series)} · Start test →</div>
      </a>`).join('');
    const empty = $('#empty');
    if (!list.length) {
      empty.classList.remove('hidden');
      empty.textContent = f.module === 'General Training' && !words.length && f.skill === 'All' && f.series === 'All'
        ? 'General Training tests are not in the library yet — all current tests are Academic.'
        : 'No tests match your search. Try fewer words or reset the filters.';
    } else empty.classList.add('hidden');
    $('#more').classList.toggle('hidden', list.length <= f.shown);
    $('#more').textContent = `Show more (${list.length - f.shown} remaining)`;
  }

  const markAutoFocus = (e) => {
    const a = e.target.closest('a[href]');
    if (a && (e.button === 0 || e.button === 1)) {
      try { sessionStorage.setItem('ieltsAutoFocus', 'true'); } catch (err) { /* storage blocked */ }
    }
  };
  $('#grid').addEventListener('click', markAutoFocus);
  $('#grid').addEventListener('auxclick', markAutoFocus);

  draw();
}
