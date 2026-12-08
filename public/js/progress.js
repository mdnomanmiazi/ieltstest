// Per-user progress: completed tests + per-test notes (stored server-side, linked to the account).
import { api, esc, toast, currentUser } from './common.js';

const state = { completed: new Set(), notes: new Map() };   // notes: testId -> preview text
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

export const onProgress = (fn) => listeners.add(fn);
export const isComplete = (id) => state.completed.has(id);
export const hasNote = (id) => state.notes.has(id);
export const notePreview = (id) => state.notes.get(id) || '';
export const completedIds = () => state.completed;

export async function loadProgress() {
  if (!currentUser) { state.completed = new Set(); state.notes = new Map(); emit(); return; }
  const d = await api('/api/user/progress');
  state.completed = new Set(d.completed);
  state.notes = new Map(Object.entries(d.notes).map(([id, n]) => [id, n.preview]));
  emit();
}

/** Optimistic toggle; rolls back if the server call fails. */
export async function toggleComplete(id) {
  const next = !state.completed.has(id);
  next ? state.completed.add(id) : state.completed.delete(id);
  emit();
  try {
    await api('/api/user/progress/complete', { method: 'POST', json: { testId: id, completed: next } });
    toast(next ? 'Marked as completed ✓' : 'Marked as not completed', 'success');
  } catch (e) {
    next ? state.completed.delete(id) : state.completed.add(id);
    emit();
    toast(e.message, 'error');
  }
}

/** Notes editor for one test. Resolves when closed. */
export async function openNotesModal(test) {
  let saved = '';
  try { saved = (await api(`/api/user/progress/note/${encodeURIComponent(test.id)}`)).note; }
  catch (e) { toast(e.message, 'error'); return; }

  document.getElementById('notesModal')?.remove();
  const el = document.createElement('div');
  el.id = 'notesModal'; el.className = 'ia-modal'; el.style.zIndex = '85';
  el.innerHTML = `<div class="ia-card wide" role="dialog" aria-modal="true" aria-labelledby="nmTitle">
    <button class="ia-x" data-close aria-label="Close">×</button>
    <div class="ia-icon">📝</div>
    <h2 class="ia-h" id="nmTitle">My notes</h2>
    <p class="ia-p" style="margin-bottom:8px">${esc(test.title)}</p>
    <textarea class="ia-ta" maxlength="4000" placeholder="Score, mistakes to remember, new vocabulary…" aria-label="Notes"></textarea>
    <div class="ia-meta"><span data-status></span><span data-count>0 / 4000</span></div>
    <div class="ia-row">
      <button class="ia-btn ia-btn-primary" data-save>Save note</button>
      <button class="ia-btn ia-btn-danger" data-clear>Delete note</button>
      <button class="ia-btn" data-close>Close</button>
    </div></div>`;
  document.body.append(el);
  const ta = el.querySelector('textarea'), status = el.querySelector('[data-status]'), count = el.querySelector('[data-count]');
  const save = el.querySelector('[data-save]');
  ta.value = saved;
  const dirty = () => ta.value.trim() !== saved.trim();
  const refresh = () => { count.textContent = `${ta.value.length} / 4000`; status.textContent = dirty() ? 'Unsaved changes' : ''; };
  refresh();
  ta.addEventListener('input', refresh);
  ta.focus();

  const close = () => {
    if (dirty() && !confirm('You have unsaved changes. Close without saving?')) return;
    el.remove(); document.removeEventListener('keydown', onKey);
  };
  async function persist(text) {
    save.disabled = true; status.textContent = 'Saving…';
    try {
      const r = await api('/api/user/progress/note', { method: 'POST', json: { testId: test.id, note: text } });
      saved = r.note; ta.value = r.note;
      r.hasNote ? state.notes.set(test.id, r.preview) : state.notes.delete(test.id);
      emit(); refresh(); status.textContent = r.hasNote ? 'Saved ✓' : 'Note deleted';
    } catch (e) { status.textContent = ''; toast(e.message, 'error'); }
    save.disabled = false;
  }
  const onKey = (e) => {
    if (e.key === 'Escape') close();
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') persist(ta.value);
  };
  document.addEventListener('keydown', onKey);
  el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  save.addEventListener('click', () => persist(ta.value));
  el.querySelector('[data-clear]').addEventListener('click', () => {
    if (saved || ta.value) { if (confirm('Delete this note?')) persist(''); }
  });
}
