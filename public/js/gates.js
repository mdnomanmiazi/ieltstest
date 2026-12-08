// Access gates: login + Chrome-extension handshake. Used by the library and the exam workspace.
import { currentUser, openAuth, refreshSession, esc } from './common.js';

export const EXTENSION_ZIP = '/downloads/ieltsai-extension.zip';

/**
 * Live handshake with the extension's content script: post a ping, wait for the matching pong.
 * (The extension also sets <html data-ieltsai-extension="x.y.z">, but that attribute can be stale
 * if the extension is disabled while the page stays open, so the ping is the source of truth.)
 */
export function detectExtension(timeoutMs = 900) {
  return new Promise((resolve) => {
    const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true; clearTimeout(timer); window.removeEventListener('message', onMsg); resolve(ok);
    };
    const onMsg = (e) => {
      const d = e.data;
      if (e.source === window && d && d.type === 'IELTSAI_EXT_PONG' && d.nonce === nonce) finish(true);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    window.addEventListener('message', onMsg);
    window.postMessage({ type: 'IELTSAI_EXT_PING', nonce }, location.origin);
  });
}

function layer({ dismissible, html, wide = false, onClose }) {
  const el = document.createElement('div');
  el.className = 'ia-modal';
  el.innerHTML = `<div class="ia-card${wide ? ' wide' : ''}" role="dialog" aria-modal="true">
    ${dismissible ? '<button class="ia-x" data-close aria-label="Close">×</button>' : ''}${html}</div>`;
  document.body.append(el);
  el.querySelector('[data-close]')?.addEventListener('click', () => { el.remove(); onClose?.(); });
  return el;
}

/** Resolves true once logged in (or immediately if already). Resolves false if a dismissible gate is closed. */
export function requireLogin({ dismissible = true, title = 'Log in to continue', text = 'Free practice tests need a free account so we can save your progress and notes.' } = {}) {
  if (currentUser) return Promise.resolve(true);
  return new Promise((resolve) => {
    const el = layer({
      dismissible, onClose: () => resolve(false),
      html: `<div class="ia-icon">🔒</div><h2 class="ia-h">${esc(title)}</h2><p class="ia-p">${esc(text)}</p>
        <div class="ia-row"><button class="ia-btn ia-btn-primary" data-login>Log in</button>
        <button class="ia-btn" data-signup>Create free account</button></div>`,
    });
    const open = (mode) => openAuth(mode, async () => { await refreshSession(); el.remove(); resolve(true); });
    el.querySelector('[data-login]').onclick = () => open('login');
    el.querySelector('[data-signup]').onclick = () => open('register');
    open('login');
  });
}

/**
 * Resolves true once the extension answers the handshake. Shows the install screen otherwise.
 * `beforeReload` lets the caller remember where the student was before the optional page reload.
 */
export async function requireExtension({ dismissible = true, beforeReload } = {}) {
  if (await detectExtension()) return true;
  return new Promise((resolve) => {
    let attempts = 0;
    const el = layer({
      dismissible, wide: true, onClose: () => resolve(false),
      html: `<div class="ia-icon">🧩</div>
        <h2 class="ia-h">Chrome Extension Required to Start Test</h2>
        <p class="ia-p">Our free tests run with the <b>ieltsai.net Exam Companion</b> extension, which switches the test into distraction-free Focus Mode for you. Installing takes about a minute:</p>
        <ol class="ia-steps">
          <li><b>Download</b> the extension ZIP with the button below.</li>
          <li><b>Unzip</b> it and keep the <span class="ia-code">ieltsai-extension</span> folder somewhere permanent (don't delete it).</li>
          <li>In Chrome, open <span class="ia-code">chrome://extensions</span> <button class="ia-btn" style="padding:2px 8px;font-size:12px" data-copy>Copy address</button> and switch on <b>Developer mode</b> (top-right).</li>
          <li>Click <b>Load unpacked</b> and choose the unzipped <span class="ia-code">ieltsai-extension</span> folder.</li>
          <li>Come back to this page and click <b>Check Again</b>. Your place is kept.</li>
        </ol>
        <div class="ia-row">
          <a class="ia-btn ia-btn-green" href="${EXTENSION_ZIP}" download>⬇ Download extension (ZIP)</a>
          <button class="ia-btn ia-btn-primary" data-check>Check Again</button>
        </div>
        <div class="ia-status" data-status role="status"></div>
        <div class="ia-note" data-reload hidden>Already installed it and still not detected? Make sure it is <b>enabled</b> on <span class="ia-code">chrome://extensions</span>, then
          <button class="ia-btn" style="padding:2px 10px;font-size:12px" data-reloadbtn>reload this page</button>.</div>
        <div class="ia-note">Works in Chrome (and Chromium browsers like Edge or Brave) on a <b>computer</b>. Phone and tablet browsers can't run extensions.</div>`,
    });
    const status = el.querySelector('[data-status]');
    const check = el.querySelector('[data-check]');
    el.querySelector('[data-copy]').onclick = async (e) => {
      try { await navigator.clipboard.writeText('chrome://extensions'); e.target.textContent = 'Copied ✓'; } catch { e.target.textContent = 'Copy failed'; }
    };
    el.querySelector('[data-reloadbtn]').onclick = () => { beforeReload?.(); location.reload(); };
    check.onclick = async () => {
      check.disabled = true; check.textContent = 'Checking…'; status.textContent = '';
      const ok = await detectExtension(1500);
      if (ok) { el.remove(); resolve(true); return; }
      attempts += 1;
      check.disabled = false; check.textContent = 'Check Again';
      status.className = 'ia-status ia-bad'; status.textContent = 'Extension not detected yet.';
      el.querySelector('[data-reload]').hidden = attempts < 1;
    };
  });
}
