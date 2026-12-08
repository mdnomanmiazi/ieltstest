// Shared helpers: API client, nav/footer, auth modal, toasts.
export const $ = (sel, root = document) => root.querySelector(sel);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* storage blocked */ } },
};
export { store };

export async function api(path, { method = 'GET', json, form } = {}) {
  const headers = {};
  const token = store.get('ia_token');
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  const res = await fetch(path, { method, headers, body, credentials: 'same-origin' });
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status; err.code = data.code; err.data = data;
    throw err;
  }
  return data;
}

export function toast(msg, type = 'info') {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.className = 'fixed bottom-4 right-4 z-[100] flex flex-col gap-2 max-w-sm'; document.body.append(box); }
  const el = document.createElement('div');
  const color = type === 'error' ? 'bg-red-600' : type === 'success' ? 'bg-emerald-600' : 'bg-slate-800';
  el.className = `${color} text-white text-sm px-4 py-3 rounded-lg shadow-lg`;
  el.textContent = msg;
  box.append(el);
  setTimeout(() => el.remove(), 5000);
}

export const fmtDate = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const fmtDateTime = (d) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export let currentUser = null;
let navActive = '';

/** Loads session, renders nav + footer. Returns the user or null. */
export async function initPage(active = '', { nav = true } = {}) {
  navActive = active;
  try { currentUser = (await api('/api/me')).user; } catch { currentUser = null; }
  if (!currentUser) store.del('ia_token');
  if (nav) renderNav(active);
  renderFooter();
  return currentUser;
}

function renderNav(active) {
  const host = $('#nav');
  if (!host) return;
  const link = (href, label, key) =>
    `<a href="${href}" class="px-3 py-2 rounded-md text-sm font-medium ${active === key ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'}">${label}</a>`;
  host.innerHTML = `
  <header class="bg-white/90 backdrop-blur border-b border-slate-200 sticky top-0 z-40">
    <div class="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
      <a href="/" class="flex items-center gap-2 font-extrabold text-lg text-slate-900"><span class="inline-flex w-8 h-8 rounded-lg bg-brand-600 text-white items-center justify-center text-sm">IA</span>ieltsai<span class="text-brand-600">.net</span></a>
      <nav class="hidden md:flex items-center gap-1">
        ${link('/#library', 'Free Tests', 'library')}${link('/speaking', 'AI Speaking', 'speaking')}${link('/#pricing', 'Pricing', 'pricing')}${currentUser ? link('/dashboard', 'Dashboard', 'dashboard') : ''}
      </nav>
      <div class="flex items-center gap-2">
        ${currentUser
          ? `<span class="hidden sm:inline text-sm text-slate-600">${esc(currentUser.name.split(' ')[0])}</span><button id="logoutBtn" class="text-sm px-3 py-1.5 rounded-md border border-slate-300 hover:bg-slate-100">Log out</button>`
          : `<button id="loginBtn" class="text-sm px-3 py-1.5 rounded-md border border-slate-300 hover:bg-slate-100">Log in</button><button id="signupBtn" class="text-sm px-3 py-1.5 rounded-md bg-brand-600 text-white hover:bg-brand-700">Sign up</button>`}
        <button id="menuBtn" class="md:hidden p-2 rounded-md hover:bg-slate-100" aria-label="Menu">☰</button>
      </div>
    </div>
    <div id="mobileMenu" class="hidden md:hidden border-t border-slate-200 px-4 py-2 flex flex-col">
      ${link('/#library', 'Free Tests', 'library')}${link('/speaking', 'AI Speaking', 'speaking')}${link('/#pricing', 'Pricing', 'pricing')}${currentUser ? link('/dashboard', 'Dashboard', 'dashboard') : ''}
    </div>
  </header>`;
  $('#menuBtn')?.addEventListener('click', () => $('#mobileMenu').classList.toggle('hidden'));
  $('#loginBtn')?.addEventListener('click', () => openAuth('login'));
  $('#signupBtn')?.addEventListener('click', () => openAuth('register'));
  $('#logoutBtn')?.addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    store.del('ia_token'); location.href = '/';
  });
}

function renderFooter() {
  const host = $('#footer');
  if (!host) return;
  host.innerHTML = `
  <footer class="bg-slate-900 text-slate-300 mt-16">
    <div class="max-w-6xl mx-auto px-4 py-10 grid gap-6 md:grid-cols-3 text-sm">
      <div><div class="font-extrabold text-white text-lg mb-2">ieltsai<span class="text-brand-400">.net</span></div>
        <p>Free IELTS Reading, Listening &amp; Writing practice, plus an AI Speaking Examiner for Bangladeshi students.</p></div>
      <div><div class="font-semibold text-white mb-2">Explore</div>
        <ul class="space-y-1"><li><a class="hover:text-white" href="/#library">Free test library</a></li><li><a class="hover:text-white" href="/speaking">AI Speaking Examiner</a></li><li><a class="hover:text-white" href="/#pricing">Pricing</a></li><li><a class="hover:text-white" href="/dashboard">Dashboard</a></li></ul></div>
      <div><div class="font-semibold text-white mb-2">Credits</div>
        <p>The free Reading, Listening and Writing materials are sourced from
        <a class="underline text-white" href="https://engnovate.com" target="_blank" rel="noopener">Engnovate</a>, and all rights to them remain with Engnovate and their respective publishers. Thank you, Engnovate, for making quality practice freely available.</p></div>
    </div>
    <div class="border-t border-slate-800 text-center text-xs py-4 text-slate-500">© ${new Date().getFullYear()} ieltsai.net. IELTS is a trademark of its respective owners. Band scores here are practice estimates, not official results.</div>
  </footer>`;
}

/** Re-reads the session (after an in-page login) and redraws the nav without reloading. */
export async function refreshSession() {
  try { currentUser = (await api('/api/me')).user; } catch { currentUser = null; }
  if ($('#nav')) renderNav(navActive);
  return currentUser;
}

/** Auth modal. onSuccess(user) runs after login/registration (default: reload); onCancel runs if it is closed. */
export function openAuth(mode = 'login', onSuccess, onCancel) {
  $('#authModal')?.remove();
  const wrap = document.createElement('div');
  wrap.id = 'authModal';
  wrap.className = 'fixed inset-0 z-[90] bg-black/50 flex items-center justify-center p-4';
  const render = (m) => {
    const reg = m === 'register';
    wrap.innerHTML = `
    <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 relative">
      <button id="authClose" class="absolute right-3 top-3 text-slate-400 hover:text-slate-700 text-xl" aria-label="Close">×</button>
      <h2 class="text-xl font-bold mb-1">${reg ? 'Create your account' : 'Welcome back'}</h2>
      <p class="text-sm text-slate-500 mb-4">${reg ? 'Free to join. Upgrade only if you want unlimited AI speaking.' : 'Log in to continue.'}</p>
      <div id="authErr" class="hidden mb-3 text-sm bg-red-50 text-red-700 border border-red-200 rounded-md px-3 py-2"></div>
      <div class="space-y-3">
        ${reg ? `<input id="aName" class="inp" placeholder="Full name" autocomplete="name"><input id="aPhone" class="inp" placeholder="Phone (01XXXXXXXXX)" autocomplete="tel" inputmode="tel">` : ''}
        <input id="aEmail" type="email" class="inp" placeholder="Email" autocomplete="email">
        <input id="aPass" type="password" class="inp" placeholder="Password${reg ? ' (min 8 characters)' : ''}" autocomplete="${reg ? 'new-password' : 'current-password'}">
        <button id="aGo" class="w-full bg-brand-600 hover:bg-brand-700 text-white font-semibold rounded-lg py-2.5">${reg ? 'Sign up' : 'Log in'}</button>
      </div>
      <p class="text-sm text-slate-500 mt-4 text-center">${reg ? 'Already have an account?' : 'New here?'}
        <button id="aSwitch" class="text-brand-700 font-semibold">${reg ? 'Log in' : 'Create an account'}</button></p>
    </div>`;
    wrap.querySelector('#authClose').onclick = () => { wrap.remove(); onCancel?.(); };
    wrap.querySelector('#aSwitch').onclick = () => render(reg ? 'login' : 'register');
    const go = async () => {
      const err = wrap.querySelector('#authErr'); err.classList.add('hidden');
      const btn = wrap.querySelector('#aGo'); btn.disabled = true; btn.textContent = 'Please wait…';
      try {
        const payload = { email: wrap.querySelector('#aEmail').value, password: wrap.querySelector('#aPass').value };
        if (reg) { payload.name = wrap.querySelector('#aName').value; payload.phone = wrap.querySelector('#aPhone').value; }
        const data = await api(`/api/auth/${reg ? 'register' : 'login'}`, { method: 'POST', json: payload });
        store.set('ia_token', data.token); store.set('ia_session', data.sessionToken);
        currentUser = data.user; wrap.remove();
        onSuccess ? onSuccess(data.user) : location.reload();
      } catch (e) {
        err.textContent = e.message; err.classList.remove('hidden');
        btn.disabled = false; btn.textContent = reg ? 'Sign up' : 'Log in';
      }
    };
    wrap.querySelector('#aGo').onclick = go;
    wrap.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
  };
  render(mode);
  document.body.append(wrap);
}

/** Starts SSLCOMMERZ checkout for the ৳499 plan (logs in first when needed). */
export async function startCheckout(btn) {
  if (!currentUser) return openAuth('register', () => startCheckout(btn));
  const old = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Redirecting to payment…'; }
  try {
    const { gatewayUrl } = await api('/api/payment/init', { method: 'POST' });
    location.href = gatewayUrl;
  } catch (e) {
    toast(e.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = old; }
  }
}

export const TAILWIND_CONFIG = {
  theme: { extend: { colors: { brand: { 50: '#eef2ff', 100: '#e0e7ff', 400: '#818cf8', 600: '#4f46e5', 700: '#4338ca' } } } },
};
