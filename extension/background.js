// When the extension is installed or updated, tabs that were already open on ieltsai.net do not get
// the content script automatically. Inject it so the site's "Check Again" button works without a reload.
const SITE_URLS = ['https://ieltsai.net/*', 'https://1nk2itijsy8cuckbngasalar.station.com.bd/*' 'https://www.ieltsai.net/*', 'http://localhost/*'];

async function injectIntoOpenSiteTabs() {
  const tabs = await chrome.tabs.query({ url: SITE_URLS });
  for (const tab of tabs) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    } catch (err) {
      /* tab not injectable (discarded, error page...) - ignore */
    }
  }
}

chrome.runtime.onInstalled.addListener(() => { injectIntoOpenSiteTabs(); });
