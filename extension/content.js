(() => {
  // One file, two jobs, chosen by the page it runs on:
  //   1) ieltsai.net  -> handshake so the web app can detect that the extension is installed + enabled
  //   2) engnovate.com -> auto-click "Focus Mode" on IELTS tests (your original behaviour)
  const SITE_HOSTS = ['ieltsai.net', 'www.ieltsai.net', 'localhost' '1nk2itijsy8cuckbngasalar.station.com.bd'];

  if (SITE_HOSTS.includes(location.hostname)) {
    siteHandshake();
  } else {
    engnovateAutoFocus();
  }

  // ------------------------------------------------------------------ 1) ieltsai.net handshake
  function siteHandshake() {
    if (window.__ieltsaiBridge) return;               // already injected (manifest + background can both inject)
    window.__ieltsaiBridge = true;

    const VERSION = chrome.runtime.getManifest().version;

    // (a) passive marker, visible to the page's JS: <html data-ieltsai-extension="1.2.0">
    const mark = () => document.documentElement?.setAttribute('data-ieltsai-extension', VERSION);
    mark();
    if (!document.documentElement) document.addEventListener('readystatechange', mark, { once: true });   // very early injection

    // (b) live ping/pong: the page posts IELTSAI_EXT_PING {nonce}; we answer with IELTSAI_EXT_PONG {nonce, version}
    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (event.source !== window || !msg || msg.type !== 'IELTSAI_EXT_PING' || typeof msg.nonce !== 'string') return;
      window.postMessage({ type: 'IELTSAI_EXT_PONG', nonce: msg.nonce, version: VERSION }, location.origin);
    });

    // (c) announce readiness (string detail only, so it survives the isolated-world boundary)
    window.dispatchEvent(new CustomEvent('ieltsai-extension-ready', { detail: VERSION }));
  }

  // ------------------------------------------------------------------ 2) Engnovate auto focus (unchanged logic)
  function engnovateAutoFocus() {
    const TARGETS = [
      {
        btn: '#ielts-reading-focus-mode-button',
        active: '.ielts-reading-test-container.ielts-reading-focus-mode',
      },
      {
        btn: '#ielts-listening-focus-mode-button',
        active: '.ielts-listening-test-container.ielts-listening-focus-mode',
      },
      {
        btn: '#ielts-writing-focus-mode-button',
        active: '.ielts-writing-test-container.ielts-writing-focus-mode',
      },
    ];

    let triggered = false;

    function tryEnableFocus() {
      if (triggered) return true;

      for (const { btn, active } of TARGETS) {
        if (document.querySelector(active)) {
          triggered = true;
          return true;
        }

        const button = document.querySelector(btn);
        if (button) {
          button.click();
          triggered = true;
          return true;
        }
      }
      return false;
    }

    if (tryEnableFocus()) return;

    const observer = new MutationObserver(() => {
      if (tryEnableFocus()) {
        observer.disconnect();
        clearInterval(timer);
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });

    const timer = setInterval(() => {
      if (tryEnableFocus()) {
        observer.disconnect();
        clearInterval(timer);
      }
    }, 300);

    setTimeout(() => {
      observer.disconnect();
      clearInterval(timer);
    }, 20000);
  }
})();
