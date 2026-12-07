import { initPage, api, $, esc, fmtDate, fmtDateTime, startCheckout, openAuth, toast } from './common.js';

const user = await initPage('dashboard');
if (!user) {
  $('#loggedOut').classList.remove('hidden');
  $('#goLogin').onclick = () => openAuth('login');
} else {
  $('#content').classList.remove('hidden');
  $('#hello').textContent = `Signed in as ${user.name} · ${user.email}`;
  const params = new URLSearchParams(location.search);
  const pay = params.get('payment');
  if (pay) history.replaceState({}, '', '/dashboard');
  await load(pay === 'success');
  banner(pay);
}

function banner(pay) {
  const b = $('#payBanner');
  const m = {
    failed: ['bg-red-50 text-red-700 border border-red-200', 'Payment failed. You have not been charged. Please try again.'],
    cancelled: ['bg-slate-100 text-slate-700 border border-slate-200', 'Payment cancelled. No charge was made.'],
  }[pay];
  if (m) { b.className = `rounded-xl px-4 py-3 text-sm ${m[0]}`; b.textContent = m[1]; }
}

async function load(confirming) {
  let d = await api('/api/dashboard');
  if (confirming) {
    // IPN can arrive a few seconds after the browser redirect — poll until the plan shows as active.
    const b = $('#payBanner');
    b.className = 'rounded-xl px-4 py-3 text-sm bg-amber-50 text-amber-900 border border-amber-200';
    b.textContent = '⏳ Confirming your payment with SSLCOMMERZ…';
    for (let i = 0; i < 10 && !d.payments.some((p) => p.status === 'VALIDATED' && Date.now() - new Date(p.validated_at) < 10 * 60 * 1000); i++) {
      await new Promise((r) => setTimeout(r, 3000));
      d = await api('/api/dashboard');
    }
    const ok = d.payments.some((p) => p.status === 'VALIDATED' && Date.now() - new Date(p.validated_at) < 10 * 60 * 1000);
    b.className = `rounded-xl px-4 py-3 text-sm ${ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-amber-50 text-amber-900 border border-amber-200'}`;
    b.textContent = ok ? '🎉 Payment confirmed — your plan is active!'
      : 'We have not received confirmation yet. If you were charged, your plan activates automatically within a few minutes — refresh this page shortly.';
  }
  renderPlan(d.user.subscription);
  renderResults(d.results);
  renderPayments(d.payments);
}

function renderPlan(s) {
  const soon = s.active && s.daysRemaining <= 3;
  const pct = s.active ? Math.min(100, (s.secondsRemaining / (s.planDays * 86400)) * 100) : 0;
  const showBtn = !s.active || soon;
  $('#planCard').innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <div class="text-xs font-semibold uppercase tracking-wide text-slate-500">Unlimited AI Speaking Practice</div>
        <div class="text-2xl font-extrabold mt-1 ${s.active ? (soon ? 'text-amber-600' : 'text-emerald-600') : 'text-slate-700'}">
          ${s.active ? `Active — ${s.daysRemaining} day${s.daysRemaining === 1 ? '' : 's'} remaining` : s.expiresAt ? 'Expired' : 'No active plan'}</div>
        <div class="text-sm text-slate-500 mt-1">${s.expiresAt ? `${s.active ? 'Expires' : 'Expired'} on <b>${fmtDate(s.expiresAt)}</b>` : 'Subscribe to unlock unlimited full speaking tests and Band scorecards.'}</div>
      </div>
      ${showBtn ? `<button id="renewBtn" class="bg-brand-600 hover:bg-brand-700 text-white font-semibold rounded-lg px-6 py-3">${s.expiresAt ? `Renew for ${s.planDays} Days (৳${s.price})` : `Get ${s.planDays} Days (৳${s.price})`}</button>` : `<a href="/speaking" class="bg-brand-600 hover:bg-brand-700 text-white font-semibold rounded-lg px-6 py-3">Start a speaking test</a>`}
    </div>
    ${s.active ? `<div class="mt-4 h-2 bg-slate-100 rounded-full"><div class="h-2 rounded-full ${soon ? 'bg-amber-500' : 'bg-emerald-500'}" style="width:${pct}%"></div></div>` : ''}
    ${soon ? '<p class="text-sm text-amber-700 mt-3">Your plan ends soon. Renewing now adds 30 days on top of your remaining time — nothing is lost.</p>' : ''}
    <p class="text-xs text-slate-500 mt-4">One-time payment via bKash, Nagad, Rocket or Visa/Mastercard. No auto-debit.</p>`;
  $('#renewBtn')?.addEventListener('click', (e) => startCheckout(e.currentTarget));
}

function renderResults(rows) {
  if (!rows.length) { $('#results').innerHTML = '<p class="text-sm text-slate-500">No scored tests yet. Finish a speaking test to see your bands here.</p>'; return; }
  $('#results').innerHTML = `<table class="w-full text-sm"><thead><tr class="text-left text-slate-500 border-b">
    <th class="py-2 pr-3">Date</th><th class="pr-3">Overall</th><th class="pr-3">Fluency</th><th class="pr-3">Lexical</th><th class="pr-3">Grammar</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr class="border-b last:border-0 align-top"><td class="py-2 pr-3 whitespace-nowrap">${fmtDateTime(r.createdAt)}</td>
      <td class="pr-3 font-bold text-brand-700">${r.overallBand.toFixed(1)}</td><td class="pr-3">${r.scores.fluencyCoherence}</td>
      <td class="pr-3">${r.scores.lexicalResource}</td><td class="pr-3">${r.scores.grammaticalRange}</td>
      <td><button data-id="${r.id}" class="text-brand-700 hover:underline whitespace-nowrap">Tips</button></td></tr>
      <tr id="tips-${r.id}" class="hidden bg-slate-50"><td colspan="6" class="p-3"><div class="text-xs text-slate-500 mb-1">${esc(r.scores.pronunciationNotes || '')}</div>
      <ul class="list-disc list-inside space-y-1">${(r.scores.actionableTips || []).map((t) => `<li>${esc(t)}</li>`).join('')}</ul></td></tr>`).join('')}
    </tbody></table>`;
  $('#results').querySelectorAll('button[data-id]').forEach((b) => b.addEventListener('click', () => $(`#tips-${b.dataset.id}`).classList.toggle('hidden')));
}

function renderPayments(rows) {
  if (!rows.length) { $('#payments').innerHTML = '<p class="text-sm text-slate-500">No payments yet.</p>'; return; }
  const badge = (s) => `<span class="text-xs font-semibold rounded-full px-2 py-0.5 ${s === 'VALIDATED' ? 'bg-emerald-100 text-emerald-700' : s === 'PENDING' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-600'}">${esc(s)}</span>`;
  $('#payments').innerHTML = `<table class="w-full text-sm"><thead><tr class="text-left text-slate-500 border-b"><th class="py-2 pr-3">Date</th><th class="pr-3">Reference</th><th class="pr-3">Amount</th><th>Status</th></tr></thead><tbody>
    ${rows.map((p) => `<tr class="border-b last:border-0"><td class="py-2 pr-3 whitespace-nowrap">${fmtDateTime(p.created_at)}</td><td class="pr-3 font-mono text-xs">${esc(p.tran_id)}</td><td class="pr-3">৳${Number(p.amount).toFixed(0)}</td><td>${badge(p.status)}</td></tr>`).join('')}</tbody></table>`;
}
